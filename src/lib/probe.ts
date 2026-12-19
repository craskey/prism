// "Which element is at (x, y)?" across frames (SPEC §6 Element, §19 R4).
// The top frame asks; each iframe that runs a probe answers in its own coordinates,
// asking its own child frames the same way; parents add their iframe's content offset.
// Messages carry a fixed tag; production hardening (per-session nonce) is tracked in SPEC §19.

import type { Rect } from './messages';

export const PROBE = '__prism_probe';

export type Hit = { rect: Rect; label: string; el: Element | null };

type AskMsg = { [PROBE]: 'at'; id: number; x: number; y: number };
// The child always answers (rect null when nothing is there), so the parent never waits out the timeout.
type HitMsg = { [PROBE]: 'hit'; id: number; rect: Rect | null; label: string };

const CHILD_TIMEOUT_MS = 80;
let nextId = 1;
const pending = new Map<number, { source: Window; resolve: (h: HitMsg | null) => void }>();

export function label(el: Element, r: { width: number; height: number }) {
  const id = el.id ? `#${el.id}` : '';
  const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : '';
  return `${el.tagName.toLowerCase()}${id}${cls} · ${Math.round(r.width)}×${Math.round(r.height)}`;
}

const toRect = (r: DOMRect): Rect => ({ x: r.x, y: r.y, width: r.width, height: r.height });

// Where an iframe's content starts inside this frame's viewport, and its CSS transform scale
// (rendered size ÷ layout size), so transformed or zoomed iframes map correctly.
function contentBox(f: HTMLElement) {
  const r = f.getBoundingClientRect();
  const s = getComputedStyle(f);
  const scale = f.offsetWidth ? r.width / f.offsetWidth : 1;
  return {
    x: r.x + (f.clientLeft + parseFloat(s.paddingLeft)) * scale,
    y: r.y + (f.clientTop + parseFloat(s.paddingTop)) * scale,
    scale,
  };
}

export function rectHit(el: Element): Hit {
  const r = el.getBoundingClientRect();
  return { rect: toRect(r), label: label(el, r), el };
}

// `skip` excludes Prism's own overlay in the top frame.
export async function hitAt(x: number, y: number, skip?: Element): Promise<Hit | null> {
  const el = document.elementsFromPoint(x, y).find((e) => !skip || (e !== skip && !skip.contains(e)));
  if (!el) return null;
  if (el instanceof HTMLIFrameElement || el instanceof HTMLFrameElement) {
    const win = el.contentWindow;
    if (win) {
      const box = contentBox(el);
      const s = box.scale;
      const child = await ask(win, (x - box.x) / s, (y - box.y) / s);
      if (child?.rect) {
        const r = child.rect;
        return { rect: { x: box.x + r.x * s, y: box.y + r.y * s, width: r.width * s, height: r.height * s }, label: child.label, el: null };
      }
    }
  }
  return rectHit(el);
}

function ask(win: Window, x: number, y: number): Promise<HitMsg | null> {
  const id = nextId++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve(null);
    }, CHILD_TIMEOUT_MS);
    pending.set(id, {
      source: win,
      resolve: (h) => {
        clearTimeout(timer);
        pending.delete(id);
        resolve(h);
      },
    });
    win.postMessage({ [PROBE]: 'at', id, x, y } satisfies AskMsg, '*');
  });
}

// Every frame (top included) listens for answers from its children; child frames also answer their parent.
export function listen(answerParent: boolean) {
  window.addEventListener('message', async (e) => {
    const msg = e.data as AskMsg | HitMsg | undefined;
    if (!msg || typeof msg !== 'object' || !(PROBE in msg)) return;
    if (msg[PROBE] === 'hit') {
      const p = pending.get(msg.id);
      if (p && p.source === e.source) p.resolve(msg);
    } else if (msg[PROBE] === 'at' && answerParent && e.source === window.parent) {
      const hit = await hitAt(msg.x, msg.y);
      const reply: HitMsg = { [PROBE]: 'hit', id: msg.id, rect: hit?.rect ?? null, label: hit?.label ?? '' };
      window.parent.postMessage(reply, '*');
    }
  });
}
