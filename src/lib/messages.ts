// Every message between Prism's parts. `to` routes broadcasts that several listeners receive.

import type { CaptureMeta } from './captures';
import type { Sensitive, SensitiveKind } from './redact';
import type { FlowAction } from './flows';

export type Rect = { x: number; y: number; width: number; height: number };

// A scrolling region: the page, or a scrolling box inside it.
export type ScrollTarget = 'page' | 'box';

export type PageMetrics = {
  scrollHeight: number; // of the region
  viewportHeight: number; // the region's visible height
  viewportWidth: number; // the tab viewport's width (for scale)
  tabHeight: number; // the tab viewport's height: tab-capture streams are sized from the tab, never the region
  clip: Rect; // the region's visible box inside the tab viewport
  dpr: number;
  scrollY: number; // the region's scroll position before capture
  found: { kind: SensitiveKind; rect: Rect }[]; // sensitive spans, in region CSS px (scroll 0 = top)
};

// content script → background
export type ToBackground =
  | { to: 'bg'; type: 'overlay-painted'; t0: number; warm: boolean }
  // Recording (SPEC §8.1): from the menu, and progress from the offscreen recorder.
  | { to: 'bg'; type: 'rec-start' }
  | { to: 'bg'; type: 'bubble-ready'; ok: boolean; error?: string } // camera / mic allowed and live (or can't be)
  | { to: 'bg'; type: 'bubble-lost'; error?: string } // the camera died mid-recording
  | { to: 'bg'; type: 'rec-pause'; on: boolean }
  | { to: 'bg'; type: 'rec-stop'; keep: boolean }
  | { to: 'bg'; type: 'rec-status' }
  | { to: 'bg'; type: 'rec-tick'; elapsed: number }
  | { to: 'bg'; type: 'rec-limit' }
  | { to: 'bg'; type: 'rec-ended' }
  | { to: 'bg'; type: 'save'; dataUrl: string; meta: CaptureMeta; sensitive: Sensitive[] }
  | { to: 'bg'; type: 'capture-visible' }
  | { to: 'bg'; type: 'full-page'; meta: CaptureMeta; target: ScrollTarget }
  | { to: 'bg'; type: 'probe-frames' }
  | { to: 'bg'; type: 'log'; entry: Omit<SpikeEntry, 'id' | 'at'> }
  | { to: 'bg'; type: 'capture-failed'; error: string } // the overlay couldn't finish a capture
  | { to: 'bg'; type: 'failure-seen'; tabId?: number; at: number } // the menu showed why the last capture failed
  | { to: 'bg'; type: 'open-capture'; id: string }
  | { to: 'bg'; type: 'trash'; id: string }
  | { to: 'bg'; type: 'index' } // OCR any capture that hasn't been read yet
  | { to: 'bg'; type: 'leave-page' } // the editor's Done: back to where it was opened from
  | { to: 'bg'; type: 'open-library'; leave?: boolean } // leave: the page asking is done (e.g. its video went to Trash)
  | { to: 'bg'; type: 'open-diagnostics' } // the log of what Prism did (timings, camera drops…) // the one-time camera / mic permission page
  | { to: 'bg'; type: 'menu-capture'; mode: 'area' | 'visible' | 'full' } // from the toolbar menu
  | { to: 'bg'; type: 'download'; id: string; dataUrl: string } // thumbnail Save, named after the capture
  // Flows (SPEC §7)
  | { to: 'bg'; type: 'flow-hello' }
  | { to: 'bg'; type: 'flow-event'; action: FlowAction }
  | { to: 'bg'; type: 'flow-start' }
  | { to: 'bg'; type: 'flow-stop' }
  | { to: 'bg'; type: 'flow-step' } // the pill's + Step
  | { to: 'bg'; type: 'flow-undo' } // take the last step back
  | { to: 'bg'; type: 'flow-status' }
  | { to: 'bg'; type: 'open-flow'; id: string }
  | { to: 'bg'; type: 'ocr-now'; id: string }; // reply: { text, lines }

// Reply to 'save' and 'full-page'. `dataUrl` is what to copy: secrets already hidden.
export type Saved = { id: string; dataUrl: string; ms: number; hidden: number; flowStep?: number };

// background → overlay (top frame)
export type ToOverlay =
  // `then`: capture right away instead of waiting for a selection (from the toolbar menu).
  | { type: 'open'; snapshot: string; t0: number; then?: 'visible' | 'full' }
  | { type: 'repeat'; snapshot: string }
  | { type: 'step'; snapshot: string } // a flow step: the visible page, saved quietly
  | { type: 'prepare-capture' }
  | { type: 'fp-prepare'; target: ScrollTarget }
  | { type: 'fp-scroll'; y: number; index: number }
  | { type: 'fp-restore' }
  | { type: 'dev-saved'; id: string; counts: { errors: number; warnings: number; failed: number } }; // console + network kept with a capture

// background → offscreen document
export type ToOffscreen =
  | { to: 'offscreen'; type: 'b-start'; streamId: string; viewportWidth: number; viewportHeight: number; dpr: number; totalHeight: number; clip: Rect }
  | { to: 'offscreen'; type: 'b-grab'; y: number; scrolledAt: number }
  | { to: 'offscreen'; type: 'b-finish' }
  | { to: 'offscreen'; type: 'b-stop' } // abandon a run: release the stream (and Chrome's sharing indicator)
  | { to: 'offscreen'; type: 'ocr'; ids: string[] }
  | { to: 'offscreen'; type: 'ocr-now'; id: string }
  | { to: 'offscreen'; type: 'rec-start'; streamId: string; width: number; height: number; mic: boolean; meta: Omit<CaptureMeta, 'kind' | 'scale'> }
  | { to: 'offscreen'; type: 'rec-pause'; on: boolean }
  | { to: 'offscreen'; type: 'rec-stop'; keep: boolean }
  | { to: 'offscreen'; type: 'rec-state' };

// Diagnostics log (timings, pass/fail), shown on the lab page and read by e2e tests.
export type SpikeEntry = {
  id: string;
  at: number;
  spike: 'latency' | 'clipboard' | 'full-page-A' | 'full-page-B' | 'element' | 'visible' | 'area' | 'record' | 'devtools';
  ok: boolean;
  ms?: number;
  detail: string;
  url?: string;
};
