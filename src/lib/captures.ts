// Every capture Prism takes, stored locally (SPEC §11, §15.3 subset for v0.1).
// Blobs live in IndexedDB for now; the Library step decides on OPFS.

export type Env = {
  browser: string;
  os: string;
  viewport: [number, number];
  dpr: number;
};

export type CaptureKind = 'area' | 'element' | 'visible' | 'full-page' | 'delayed' | 'repeat';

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
  edit?: Edit;
  deletedAt?: number;
};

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

export async function saveCapture(blob: Blob, meta: CaptureMeta): Promise<Capture> {
  const bmp = await createImageBitmap(blob);
  const capture: Capture = {
    ...meta,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    domain: safeHost(meta.url),
    width: bmp.width,
    height: bmp.height,
    blob,
  };
  bmp.close();
  await run('readwrite', (s) => s.put(capture));
  return capture;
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

export async function saveEdit(id: string, edit: Edit) {
  const c = await getCapture(id);
  if (c) await run('readwrite', (s) => s.put({ ...c, edit }));
}

// Soft delete: Trash keeps it 30 days (SPEC §5.6).
export async function trashCapture(id: string) {
  const c = await getCapture(id);
  if (c) await run('readwrite', (s) => s.put({ ...c, deletedAt: Date.now() }));
}

function safeHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}
