// Every capture Prism takes, stored locally (SPEC §11, §15.3 subset for v0.1).

import type { OcrLines } from './livetext';
import type { Sensitive } from './redact';
// Blobs live in IndexedDB for now; the Library step decides on OPFS.

export type Env = {
  browser: string;
  os: string;
  viewport: [number, number];
  dpr: number;
};

export type CaptureKind = 'area' | 'element' | 'visible' | 'full-page' | 'scroll' | 'delayed' | 'repeat';

export type CaptureMeta = {
  kind: CaptureKind;
  url: string;
  pageTitle: string;
  env: Env;
  // Image pixels per CSS pixel, measured from the captured bitmap (not devicePixelRatio).
  scale: number;
};

// Editor state, stored beside the untouched original (SPEC §5.3: non-destructive).
export type Edit = { layers: unknown[]; crop: { x: number; y: number; width: number; height: number } | null };

export type Capture = CaptureMeta & {
  id: string;
  createdAt: number;
  domain: string;
  width: number;
  height: number;
  blob: Blob;
  // Small preview for the Library grid; re-rendered when edits change.
  thumb?: Blob;
  // Text read from the image (SPEC §11). Undefined until OCR has run; '' when there is none.
  ocrText?: string;
  // Word boxes for Live Text selection, in image pixels.
  ocrLines?: OcrLines;
  // What Prism found at capture time (image pixels); secrets are blurred via `edit`, the rest suggested.
  sensitive?: Sensitive[];
  edit?: Edit;
  deletedAt?: number;
};

export const TRASH_DAYS = 30;
const THUMB_WIDTH = 480;
const THUMB_MAX_HEIGHT = 720; // tall full-page captures are cut to their top

const DB = 'prism';
const STORE = 'captures';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore(STORE, { keyPath: 'id' });
      s.createIndex('createdAt', 'createdAt');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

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

async function update(id: string, patch: Partial<Capture> | ((c: Capture) => Partial<Capture>)) {
  const c = await getCapture(id);
  if (!c) return;
  await run('readwrite', (s) => s.put({ ...c, ...(typeof patch === 'function' ? patch(c) : patch) }));
}

// Newest first. IndexedDB hands back blob references, not bytes, so this stays light.
export async function listCaptures(): Promise<Capture[]> {
  const all = await run<Capture[]>('readonly', (s) => s.getAll());
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export const setOcr = (id: string, ocrText: string, ocrLines: OcrLines) => update(id, { ocrText, ocrLines });
export const setThumb = (id: string, thumb: Blob) => update(id, { thumb });
export const restoreCapture = (id: string) => update(id, { deletedAt: undefined });
export const deleteForever = (id: string) => run('readwrite', (s) => s.delete(id));

export async function purgeTrash(now = Date.now()) {
  const cutoff = now - TRASH_DAYS * 24 * 60 * 60 * 1000;
  for (const c of await listCaptures()) if (c.deletedAt && c.deletedAt < cutoff) await deleteForever(c.id);
}

// Readable name without AI: the page title minus a trailing " – Site" suffix.
export function displayTitle(c: Pick<Capture, 'pageTitle' | 'domain'>) {
  const t = c.pageTitle.split(/\s+[|–—-]\s+(?=[^|–—-]+$)/)[0]?.trim();
  return t || c.domain || 'Untitled capture';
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
