// Minimal IndexedDB store for capture blobs. Shared by background, offscreen and lab (same extension origin).
// Week-1 spike only; the real library moves blobs to OPFS (SPEC §11).

import type { SpikeEntry } from './messages';

const DB = 'prism-spike';
const BLOBS = 'blobs';
const LOG = 'log';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(BLOBS);
      req.result.createObjectStore(LOG, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const saveBlob = (id: string, blob: Blob) => tx(BLOBS, 'readwrite', (s) => s.put(blob, id));
export const getBlob = (id: string) => tx<Blob | undefined>(BLOBS, 'readonly', (s) => s.get(id));

export async function addLog(entry: Omit<SpikeEntry, 'id' | 'at'>): Promise<SpikeEntry> {
  const full: SpikeEntry = { ...entry, id: crypto.randomUUID(), at: Date.now() };
  await tx(LOG, 'readwrite', (s) => s.put(full));
  return full;
}

export const listLog = () => tx<SpikeEntry[]>(LOG, 'readonly', (s) => s.getAll());
export const clearLog = () => tx(LOG, 'readwrite', (s) => s.clear());
