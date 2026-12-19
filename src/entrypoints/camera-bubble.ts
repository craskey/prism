// Prism's frame on the recorded page (SPEC §8.1). It asks for the camera / mic right here, when you
// press Record (a short note points at Chrome's prompt), then shows your camera in a circle: drag it
// anywhere, hover for three sizes; where you leave it is remembered. With only the mic, it leaves as
// soon as the mic is allowed. Nothing shows until there's something real to show.

import { getPrefs, setPrefs, type Prefs } from '@/lib/prefs';

declare global {
  interface Window {
    __prismBubble?: boolean;
    // What to ask for, set by the background just before injecting. Unset on later page loads,
    // where only the camera picture is needed (the mic was already allowed).
    __prismBubbleWants?: { cam: boolean; mic: boolean };
  }
}

const SIZES = { s: 120, m: 180, l: 260 } as const;

export default defineUnlistedScript(() => {
  if (window.top !== window || window.__prismBubble) return;
  window.__prismBubble = true;
  void mount();
});

const CSS = /* css */ `
:host { all: initial; }
.bubble { position: fixed; z-index: 2147483645; border-radius: 50%; box-shadow: 0 8px 28px rgba(0,0,0,.35); cursor: grab; touch-action: none;
  opacity: 0; transform: scale(.92); pointer-events: none; transition: opacity 160ms, transform 160ms cubic-bezier(.2,.8,.2,1); }
.bubble.live { opacity: 1; transform: none; pointer-events: auto; }
.bubble.drag { cursor: grabbing; }
.bubble.hidden-frame { width: 1px !important; height: 1px !important; box-shadow: none; }
iframe { width: 100%; height: 100%; border: 0; border-radius: 50%; pointer-events: none; display: block; color-scheme: normal; }
.cover { position: absolute; inset: 0; border-radius: 50%; }
.sizes { position: absolute; left: 50%; bottom: -14px; transform: translateX(-50%); display: flex; gap: 2px; padding: 3px;
  border-radius: 999px; background: #17171D; border: 1px solid #26262E; opacity: 0; transition: opacity 120ms; }
.bubble.live:hover .sizes { opacity: 1; }
.sizes button { all: unset; cursor: pointer; width: 22px; height: 20px; border-radius: 999px; text-align: center;
  font: 600 10px/20px -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif; color: #8B8B97; }
.sizes button.on { background: #6B8AFF; color: #0E0E12; }
.ask { position: fixed; left: 16px; top: 16px; z-index: 2147483646; max-width: 340px; padding: 12px 14px; border-radius: 12px;
  background: #17171D; border: 1px solid #26262E; color: #ECECF1; box-shadow: 0 8px 24px rgba(0,0,0,.35);
  font: 500 13px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif; animation: in 140ms cubic-bezier(.2,.8,.2,1); }
.ask b { font-weight: 600; }
.ask small { display: block; margin-top: 4px; color: #8B8B97; font-size: 12px; }
@keyframes in { from { opacity: 0; transform: translateY(-6px); } }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
`;

async function mount() {
  const wants = window.__prismBubbleWants ?? { cam: true, mic: false };
  const prefs = await getPrefs();
  let pos: Prefs['bubble'] = { ...prefs.bubble };

  const host = document.createElement('prism-bubble');
  const root = host.attachShadow({ mode: 'closed' });
  const src = browser.runtime.getURL(`/bubble.html?cam=${wants.cam ? 1 : 0}&mic=${wants.mic ? 1 : 0}` as '/bubble.html');
  root.innerHTML = `<style>${CSS}</style>
<div class="bubble${wants.cam ? '' : ' hidden-frame'}">
  <iframe src="${src}" allow="camera; microphone" title="Your camera"></iframe>
  <div class="cover"></div>
  <div class="sizes">${(['s', 'm', 'l'] as const).map((k) => `<button data-s="${k}" title="Size ${k.toUpperCase()}">${k.toUpperCase()}</button>`).join('')}</div>
</div>`;
  document.documentElement.append(host);
  const bubble = root.querySelector<HTMLDivElement>('.bubble')!;

  // Kept on screen whatever the window size.
  const place = () => {
    if (!wants.cam) return Object.assign(bubble.style, { right: '0px', bottom: '0px' });
    const d = SIZES[pos.size];
    pos.right = Math.max(8, Math.min(innerWidth - d - 8, pos.right));
    pos.bottom = Math.max(8, Math.min(innerHeight - d - 8, pos.bottom));
    Object.assign(bubble.style, { width: `${d}px`, height: `${d}px`, right: `${pos.right}px`, bottom: `${pos.bottom}px` });
    root.querySelectorAll<HTMLButtonElement>('.sizes button').forEach((b) => b.classList.toggle('on', b.dataset.s === pos.size));
  };
  place();
  addEventListener('resize', place);
  const remember = () => void setPrefs({ bubble: pos });

  root.querySelector('.sizes')!.addEventListener('click', (e) => {
    const s = (e.target as HTMLElement).closest('button')?.dataset.s as Prefs['bubble']['size'] | undefined;
    if (!s) return;
    pos = { ...pos, size: s };
    place();
    remember();
  });

  let drag: { x: number; y: number; right: number; bottom: number } | null = null;
  bubble.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('.sizes')) return;
    drag = { x: e.clientX, y: e.clientY, right: pos.right, bottom: pos.bottom };
    bubble.setPointerCapture(e.pointerId);
    bubble.classList.add('drag');
  });
  bubble.addEventListener('pointermove', (e) => {
    if (!drag) return;
    pos = { ...pos, right: drag.right - (e.clientX - drag.x), bottom: drag.bottom - (e.clientY - drag.y) };
    place();
  });
  bubble.addEventListener('pointerup', () => {
    if (!drag) return;
    drag = null;
    bubble.classList.remove('drag');
    remember();
  });

  // While Chrome's prompt is up: a short note pointing at it.
  let ask: HTMLElement | null = null;
  const showAsk = () => {
    const what = wants.cam && wants.mic ? 'camera and microphone' : wants.cam ? 'camera' : 'microphone';
    ask = document.createElement('div');
    ask.className = 'ask';
    ask.setAttribute('role', 'status');
    ask.innerHTML = `<b>Allow Prism to use your ${what}</b> in Chrome’s prompt to start recording.<small>Choose “Allow while visiting the site”, or Prism will ask again next time.</small>`;
    root.append(ask);
  };

  const remove = () => {
    removeEventListener('resize', place);
    removeEventListener('message', onFrame);
    host.remove();
    window.__prismBubble = false;
  };
  const tell = (msg: object) => void browser.runtime.sendMessage({ to: 'bg', ...msg }).catch(() => {});

  const frame = root.querySelector('iframe')!;
  const onFrame = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow || !e.data?.prismBubble) return;
    const { prismBubble: kind, text } = e.data as { prismBubble: string; text?: string };
    if (kind === 'log') return tell({ type: 'log', entry: { spike: 'record', ok: false, detail: text, url: location.href } });
    if (kind === 'asking') return showAsk();
    ask?.remove();
    if (kind === 'ready') {
      // Mic only: allowed, nothing to show.
      if (wants.cam) bubble.classList.add('live');
      else remove();
      return tell({ type: 'bubble-ready', ok: true });
    }
    if (kind === 'error') {
      remove();
      return tell({ type: 'bubble-ready', ok: false, error: text });
    }
    if (kind === 'lost') {
      remove();
      return tell({ type: 'bubble-lost', error: text });
    }
  };
  addEventListener('message', onFrame);

  browser.runtime.onMessage.addListener((msg: { type: string }) => {
    if (msg.type === 'bubble-off') remove();
  });
}
