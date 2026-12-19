// The camera bubble on the recorded page (SPEC §8.1): your face in a circle, recorded with the tab.
// Drag it anywhere; hover for three sizes. Where you leave it is remembered.

import { getPrefs, setPrefs, type Prefs } from '@/lib/prefs';

declare global {
  interface Window {
    __prismBubble?: boolean;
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
.bubble { opacity: 0; transform: scale(.92); transition: opacity 160ms, transform 160ms cubic-bezier(.2,.8,.2,1); }
.bubble.live { opacity: 1; transform: none; }
.bubble { position: fixed; z-index: 2147483645; border-radius: 50%; box-shadow: 0 8px 28px rgba(0,0,0,.35); cursor: grab; touch-action: none; }
.bubble.drag { cursor: grabbing; }
iframe { width: 100%; height: 100%; border: 0; border-radius: 50%; pointer-events: none; display: block; color-scheme: normal; }
.cover { position: absolute; inset: 0; border-radius: 50%; }
.sizes { position: absolute; left: 50%; bottom: -14px; transform: translateX(-50%); display: flex; gap: 2px; padding: 3px;
  border-radius: 999px; background: #17171D; border: 1px solid #26262E; opacity: 0; transition: opacity 120ms; }
.bubble:hover .sizes { opacity: 1; }
.sizes button { all: unset; cursor: pointer; width: 22px; height: 20px; border-radius: 999px; text-align: center;
  font: 600 10px/20px -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif; color: #8B8B97; }
.sizes button.on { background: #6B8AFF; color: #0E0E12; }
`;

async function mount() {
  const prefs = await getPrefs();
  let pos: Prefs['bubble'] = { ...prefs.bubble };

  const host = document.createElement('prism-bubble');
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>${CSS}</style>
<div class="bubble">
  <iframe src="${browser.runtime.getURL('/bubble.html')}" allow="camera" title="Your camera"></iframe>
  <div class="cover"></div>
  <div class="sizes">${(['s', 'm', 'l'] as const).map((k) => `<button data-s="${k}" title="Size ${k.toUpperCase()}">${k.toUpperCase()}</button>`).join('')}</div>
</div>`;
  document.documentElement.append(host);
  const bubble = root.querySelector<HTMLDivElement>('.bubble')!;

  // Kept on screen whatever the window size.
  const place = () => {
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

  const remove = () => {
    removeEventListener('resize', place);
    removeEventListener('message', onFrame);
    host.remove();
    window.__prismBubble = false;
  };

  // Hidden until the camera picture is live; if it can't be, it never shows.
  const frame = root.querySelector('iframe')!;
  const onFrame = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow || !e.data?.prismBubble) return;
    if (e.data.prismBubble === 'log') {
      void browser.runtime.sendMessage({ to: 'bg', type: 'log', entry: { spike: 'record', ok: false, detail: e.data.text, url: location.href } });
      return;
    }
    if (e.data.prismBubble === 'ready') {
      bubble.classList.add('live');
      void browser.runtime.sendMessage({ to: 'bg', type: 'bubble-ready', ok: true });
    } else {
      remove();
      void browser.runtime.sendMessage({ to: 'bg', type: 'bubble-ready', ok: false, error: e.data.text });
    }
  };
  addEventListener('message', onFrame);

  browser.runtime.onMessage.addListener((msg: { type: string }) => {
    if (msg.type === 'bubble-off') remove();
  });
}
