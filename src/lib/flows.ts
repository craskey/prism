// Flows (SPEC §7): captures bound into ordered steps, with what happened between them.

import { openDb } from './captures';

// One thing the user did between two captures. Values are kept only when they aren't sensitive.
export type FlowAction =
  | { kind: 'click'; label: string }
  | { kind: 'type'; label: string; value?: string; masked?: boolean }
  | { kind: 'select'; label: string; value?: string }
  | { kind: 'check'; label: string; checked: boolean }
  | { kind: 'submit'; label: string }
  | { kind: 'nav'; url: string; title?: string };

export type Outcome = 'pass' | 'fail';

export type FlowStep = {
  captureId: string;
  actions: FlowAction[]; // what happened since the previous step
  url: string;
  at: number;
  outcome?: Outcome;
  suggested?: Outcome; // L1: Prism's guess (e.g. an error message was visible); you confirm
  hint?: string; // why it guessed
};

export type Flow = {
  id: string;
  name: string;
  createdAt: number;
  startUrl: string;
  steps: FlowStep[];
  deletedAt?: number;
};

const STORE = 'flows';

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const getFlow = (id: string) => run<Flow | undefined>('readonly', (s) => s.get(id));
export const putFlow = (f: Flow) => run('readwrite', (s) => s.put(f));
export async function listFlows(): Promise<Flow[]> {
  return (await run<Flow[]>('readonly', (s) => s.getAll())).sort((a, b) => b.createdAt - a.createdAt);
}

export async function updateFlow(id: string, fn: (f: Flow) => Flow) {
  const f = await getFlow(id);
  if (f) await putFlow(fn(f));
}

// ── captions ─────────────────────────────────────────────────────────────────

// Compress the raw log into what a person would write: a click into a field followed by typing is
// just "typed"; repeated typing into one field is one entry; a reload to the same page is noise.
export function tidy(actions: FlowAction[]): FlowAction[] {
  const out: FlowAction[] = [];
  for (const a of actions) {
    const last = out[out.length - 1];
    if (a.kind === 'type' && last?.kind === 'type' && last.label === a.label) {
      out[out.length - 1] = a;
      continue;
    }
    if (a.kind === 'type' && last?.kind === 'click' && last.label === a.label) {
      out[out.length - 1] = a;
      continue;
    }
    if (a.kind === 'nav' && last?.kind === 'nav') {
      out[out.length - 1] = a;
      continue;
    }
    if (a.kind === 'submit' && last?.kind === 'click') continue; // the click that submitted says it
    out.push(a);
  }
  return out;
}

const path = (url: string) => {
  try {
    const u = new URL(url);
    return u.pathname + u.search || '/';
  } catch {
    return url;
  }
};

// One action as a phrase; `**` marks what a renderer should emphasise.
export function phrase(a: FlowAction): string {
  switch (a.kind) {
    case 'click':
      return `Clicked **${a.label}**`;
    case 'type':
      return a.masked ? `Typed into **${a.label}** (hidden)` : `Typed into **${a.label}**`;
    case 'select':
      return a.value ? `Chose **${a.value}** in **${a.label}**` : `Chose an option in **${a.label}**`;
    case 'check':
      return `${a.checked ? 'Checked' : 'Unchecked'} **${a.label}**`;
    case 'submit':
      return `Submitted **${a.label}**`;
    case 'nav':
      return `Went to **${path(a.url)}**`;
  }
}

export const caption = (actions: FlowAction[]) => tidy(actions).map(phrase).join(' · ');
