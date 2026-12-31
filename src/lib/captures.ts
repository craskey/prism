// Every capture Prism takes, stored locally (SPEC §11, §15.3 subset for v0.1).

import type { OcrLines } from './livetext';
import type { DevSnapshot } from './devsnap';
import type { Sensitive } from './redact';
// Blobs live in IndexedDB for now; the Library step decides on OPFS.

export type Env = {
  browser: string;
  os: string;
  viewport: [number, number];
  dpr: number;
};

export type CaptureKind = 'area' | 'element' | 'visible' | 'full-page' | 'scroll' | 'delayed' | 'repeat' | 'pasted' | 'video';

export type CaptureMeta = {
  kind: CaptureKind;
  url: string;
  pageTitle: string;
  env: Env;
  // Image pixels per CSS pixel, measured from the captured bitmap (not devicePixelRatio).
  scale: number;
  // First heading inside the captured region, read from the page: the default name.
  heading?: string;
  // A visible error message at capture time (role="alert" etc.): noted on a flow step.
  alert?: string;
};

// Editor state, stored beside the untouched original (SPEC §5.3: non-destructive).
export type Edit = { layers: unknown[]; crop: { x: number; y: number; width: number; height: number } | null; frame?: string | null };

export type Capture = CaptureMeta & {
  id: string;
  createdAt: number;
  domain: string;
  width: number;
  height: number;
  blob: Blob;
  // A name you gave it; wins over the heading and the page title.
  title?: string;
  // Small preview for the Library grid; re-rendered when edits change.
  thumb?: Blob;
  // Text read from the image (SPEC §11). Undefined until OCR has run; '' when there is none.
  ocrText?: string;
  // Word boxes for Live Text selection, in image pixels.
  ocrLines?: OcrLines;
  // What Prism found at capture time (image pixels); secrets are blurred via `edit`, the rest suggested.
  sensitive?: Sensitive[];
  edit?: Edit;
  // Set when the capture is a step of a flow.
  flowId?: string;
  // A screen recording (SPEC §8): `blob` is the video, `thumb` its first frame, `trim` what Save keeps.
  video?: { duration: number; mime: string; trim?: { start: number; end: number } };
  // Console + network at the capture moment, when DevTools was open on the tab (SPEC §9).
  dev?: DevSnapshot;
  deletedAt?: number;
};

export const TRASH_DAYS = 30;
const THUMB_WIDTH = 480;
const THUMB_MAX_HEIGHT = 720; // tall full-page captures are cut to their top

const DB = 'prism';
const STORE = 'captures';

// v1: captures. v2: flows (SPEC §7). Upgrades keep existing data.
export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) req.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
      if (e.oldVersion < 2) req.result.createObjectStore('flows', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const open = openDb;

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function makeThumb(source: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(source);
  const scale = Math.min(1, THUMB_WIDTH / bmp.width);
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.min(THUMB_MAX_HEIGHT, Math.round(bmp.height * scale)));
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.drawImage(bmp, 0, 0, bmp.width * scale, bmp.height * scale);
  bmp.close();
  return c.convertToBlob({ type: 'image/webp', quality: 0.85 });
}

// `rendered` (edits applied) feeds the thumbnail when there are edits, e.g. auto-blurred secrets.
export async function saveCapture(blob: Blob, meta: CaptureMeta, extra: { edit?: Edit; sensitive?: Sensitive[]; rendered?: Blob } = {}): Promise<Capture> {
  const bmp = await createImageBitmap(blob);
  const capture: Capture = {
    ...meta,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    domain: safeHost(meta.url),
    width: bmp.width,
    height: bmp.height,
    blob,
    thumb: await makeThumb(extra.rendered ?? blob),
    ...(extra.edit && { edit: extra.edit }),
    ...(extra.sensitive?.length && { sensitive: extra.sensitive }),
  };
  bmp.close();
  await run('readwrite', (s) => s.put(capture));
  return capture;
}

// A recording: no OCR (marked read), poster frame as its thumbnail.
export async function saveVideo(blob: Blob, meta: Omit<CaptureMeta, 'kind' | 'scale'>, poster: Blob, duration: number, mime: string): Promise<Capture> {
  const bmp = await createImageBitmap(poster);
  const capture: Capture = {
    ...meta,
    kind: 'video',
    scale: 1,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    domain: safeHost(meta.url),
    width: bmp.width,
    height: bmp.height,
    blob,
    thumb: await makeThumb(poster),
    ocrText: '',
    ocrLines: [],
    video: { duration, mime },
  };
  bmp.close();
  await run('readwrite', (s) => s.put(capture));
  return capture;
}

export const setVideoTrim = (id: string, trim: { start: number; end: number } | undefined) =>
  update(id, (c) => ({ video: { ...c.video!, trim } }));

// Reads and writes in one transaction, so two changes at once (your edit, and the text OCR just read)
// can't overwrite each other.
async function update(id: string, patch: Partial<Capture> | ((c: Capture) => Partial<Capture>)) {
  const db = await open();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const read = store.get(id) as IDBRequest<Capture | undefined>;
    read.onsuccess = () => {
      const c = read.result;
      if (c) store.put({ ...c, ...(typeof patch === 'function' ? patch(c) : patch) });
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

// Newest first. IndexedDB hands back blob references, not bytes, so this stays light.
export async function listCaptures(): Promise<Capture[]> {
  const all = await run<Capture[]>('readonly', (s) => s.getAll());
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export const setCaptureFlow = (id: string, flowId: string) => update(id, { flowId });
export const setOcr = (id: string, ocrText: string, ocrLines: OcrLines) => update(id, { ocrText, ocrLines });
export const setDevSnapshot = (id: string, dev: DevSnapshot) => update(id, { dev });
// An empty name goes back to the default (heading, then page title).
export const setTitle = (id: string, title: string) => update(id, { title: title.trim() || undefined });
export const setThumb = (id: string, thumb: Blob) => update(id, { thumb });
export const restoreCapture = (id: string) => update(id, { deletedAt: undefined });
export const deleteForever = (id: string) => run('readwrite', (s) => s.delete(id));

export async function purgeTrash(now = Date.now()) {
  const cutoff = now - TRASH_DAYS * 24 * 60 * 60 * 1000;
  for (const c of await listCaptures()) if (c.deletedAt && c.deletedAt < cutoff) await deleteForever(c.id);
}

// Pixels per CSS pixel of an image from elsewhere. PNGs record their resolution (pHYs chunk):
// macOS screenshots say 144 DPI, i.e. retina 2×. Anything else is taken at 1×.
export async function imageScale(blob: Blob): Promise<number> {
  if (blob.type !== 'image/png') return 1;
  const b = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
  for (let i = 8; i + 21 < b.length; ) {
    const len = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
    const type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!);
    if (type === 'pHYs') {
      const ppm = ((b[i + 8]! << 24) | (b[i + 9]! << 16) | (b[i + 10]! << 8) | b[i + 11]!) >>> 0;
      if (b[i + 16] !== 1) return 1; // resolution not in metres: unknown
      // 1× is 72 DPI on macOS and 96 DPI on Windows, so map the common values rather than divide:
      // 144 (Mac 2×) and 192 (Windows 2×) are both 2×.
      const dpi = ppm * 0.0254;
      return dpi < 110 ? 1 : dpi < 200 ? 2 : Math.round(dpi / 96);
    }
    if (type === 'IDAT') break;
    i += 12 + len;
  }
  return 1;
}

// A capture's name: yours if you gave one, else the first heading it shows, else the page title
// minus a trailing " – Site" suffix.
export function displayTitle(c: Pick<Capture, 'pageTitle' | 'domain'> & { title?: string; heading?: string }) {
  if (c.title) return c.title;
  if (c.heading) return c.heading;
  const t = c.pageTitle.split(/\s+[|–—-]\s+(?=[^|–—-]+$)/)[0]?.trim();
  return t || c.domain || 'Untitled capture';
}

// File name for downloads: the capture's name, made safe for every OS.
export function fileName(c: Parameters<typeof displayTitle>[0]) {
  const base = displayTitle(c)
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100);
  return `${base || 'Prism capture'}.png`;
}

export const getCapture = (id: string) => run<Capture | undefined>('readonly', (s) => s.get(id));

export async function latestCapture(): Promise<Capture | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).index('createdAt').openCursor(null, 'prev');
    req.onsuccess = () => resolve(req.result?.value);
    req.onerror = () => reject(req.error);
  });
}

export const saveEdit = (id: string, edit: Edit, thumb?: Blob) => update(id, thumb ? { edit, thumb } : { edit });

// Soft delete: Trash keeps it 30 days (SPEC §5.6).
export const trashCapture = (id: string) => update(id, { deletedAt: Date.now() });

function safeHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}
