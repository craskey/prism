// Every message between Prism's parts. `to` routes broadcasts that several listeners receive.

import type { CaptureMeta } from './captures';

export type Rect = { x: number; y: number; width: number; height: number };

export type PageMetrics = {
  scrollHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
  scrollY: number;
};

// content script → background
export type ToBackground =
  | { to: 'bg'; type: 'overlay-painted'; t0: number; warm: boolean }
  | { to: 'bg'; type: 'save'; dataUrl: string; meta: CaptureMeta }
  | { to: 'bg'; type: 'capture-visible' }
  | { to: 'bg'; type: 'full-page'; meta: CaptureMeta }
  | { to: 'bg'; type: 'probe-frames' }
  | { to: 'bg'; type: 'log'; entry: Omit<SpikeEntry, 'id' | 'at'> }
  | { to: 'bg'; type: 'open-capture'; id: string }
  | { to: 'bg'; type: 'trash'; id: string }
  | { to: 'bg'; type: 'index' } // OCR any capture that hasn't been read yet
  | { to: 'bg'; type: 'open-library' }
  | { to: 'bg'; type: 'ocr-now'; id: string }; // reply: { text, lines }

// Reply to 'save' and 'full-page'.
export type Saved = { id: string; dataUrl: string; ms: number };

// background → overlay (top frame)
export type ToOverlay =
  | { type: 'open'; snapshot: string; t0: number }
  | { type: 'repeat'; snapshot: string }
  | { type: 'prepare-capture' }
  | { type: 'fp-prepare' }
  | { type: 'fp-scroll'; y: number; index: number }
  | { type: 'fp-restore' };

// background → offscreen document
export type ToOffscreen =
  | { to: 'offscreen'; type: 'b-start'; streamId: string; viewportWidth: number; viewportHeight: number; dpr: number; totalHeight: number }
  | { to: 'offscreen'; type: 'b-grab'; y: number; scrolledAt: number }
  | { to: 'offscreen'; type: 'b-finish' }
  | { to: 'offscreen'; type: 'ocr'; ids: string[] }
  | { to: 'offscreen'; type: 'ocr-now'; id: string };

// Diagnostics log (timings, pass/fail), shown on the lab page and read by e2e tests.
export type SpikeEntry = {
  id: string;
  at: number;
  spike: 'latency' | 'clipboard' | 'full-page-A' | 'full-page-B' | 'element' | 'visible' | 'area';
  ok: boolean;
  ms?: number;
  detail: string;
  url?: string;
};
