// Capture overlay (SPEC §5.1, §5.2, §6). Injected on demand into the top frame.
// Frozen frame: the background snapshots the tab first; selection happens on that still image,
// so hover menus stay open and area/element/visible captures are instant crops with no flash.

import type { CaptureKind, CaptureMeta, Env } from '@/lib/captures';
import type { PageMetrics, Rect, Saved, ScrollTarget, ToBackground, ToOverlay } from '@/lib/messages';
import { hitAt, listen, rectHit, type Hit } from '@/lib/probe';
import { blobToDataUrl } from '@/lib/image';
import { CSS } from '@/overlay/styles';
import { forClipboard } from '@/lib/prefs';
import { clampZoom, fitScale } from '@/lib/fit';
import { findAlert, findHeading } from '@/lib/heading';
import { AUTO_BLUR, maskPasswords, scanDocument, toImage, unmaskPasswords, type Sensitive, type SensitiveKind } from '@/lib/redact';

declare global {
  interface Window {
    __prismOverlay?: boolean;
  }
}

const SNAP_PX = 6;
const CLICK_PX = 4; // a drag shorter than this is a click
const THUMB_MS = 6000;
const MAX_THUMBS = 3;
const DELAYS = [3, 5, 10];
const LAST_AREA_KEY = 'lastArea';

export default defineUnlistedScript(() => {
  if (window.top !== window || window.__prismOverlay) return;
  window.__prismOverlay = true;
  listen(false);
  mount();
});

const send = <T = any>(msg: ToBackground) => browser.runtime.sendMessage(msg) as Promise<T>;
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const twoFrames = async () => {
  await frame();
  await frame();
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ICON = {
  area: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 5V3a1 1 0 0 1 1-1h2M11 2h2a1 1 0 0 1 1 1v2M14 11v2a1 1 0 0 1-1 1h-2M5 14H3a1 1 0 0 1-1-1v-2"/></svg>',
  element: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="2" y="2" width="12" height="9" rx="1.5" stroke-dasharray="2 2"/><path d="M8 7l5 1.8-2.2.8-.8 2.2z" fill="currentColor"/></svg>',
  full: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="1.5" width="10" height="13" rx="1.5"/><path d="M8 5v5M5.8 8 8 10.2 10.2 8"/></svg>',
  visible: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><path d="M1.5 5.5h13"/></svg>',
  delay: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="9" r="5.5"/><path d="M8 6.5V9l1.6 1M6.5 1.5h3"/></svg>',
};

function env(): Env {
  const uad = (navigator as any).userAgentData;
  const brand = uad?.brands?.find((b: { brand: string }) => /Chrome|Edge/.test(b.brand));
  const browserName = brand ? `${brand.brand.replace('Google ', '').replace('Microsoft ', '')} ${brand.version}` : navigator.userAgent.match(/(Edg|Chrome)\/(\d+)/)?.slice(1).join(' ') ?? 'Chromium';
  return { browser: browserName, os: uad?.platform || navigator.platform, viewport: [innerWidth, innerHeight], dpr: devicePixelRatio };
}

const meta = (kind: CaptureKind, scale: number, region?: Rect, root: ParentNode = document): CaptureMeta => ({
  kind,
  url: location.href,
  pageTitle: document.title,
  env: env(),
  scale,
  heading: findHeading(region, root),
  alert: findAlert(region, root),
});

// The flow pill (flow.ts) must never be in a capture.
const pill = (show: boolean) => {
  const el = document.querySelector<HTMLElement>('prism-flow-pill');
  if (el) el.style.display = show ? '' : 'none';
};

function base64ToBlob(dataUrl: string): Blob {
  // No fetch(): page CSP can block data: URLs, but decoding by hand is never blocked.
  const [head, b64] = dataUrl.split(',');
  const bin = atob(b64!);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: head!.slice(5, head!.indexOf(';')) });
}

function mount() {
  const host = document.createElement('prism-overlay');
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `<style>${CSS}</style>
<div class="root">
  <div class="stage" hidden>
    <canvas class="frame"></canvas>
    <div class="dim"></div>
    <div class="sel" hidden><span class="size mono"></span></div>
    <div class="hl" hidden><span class="mono"></span></div>
    <div class="loupe" hidden><canvas width="15" height="15"></canvas><div class="info mono"><span class="xy"></span><span><i class="chip"></i><b class="hex"></b></span></div><div class="pick"><kbd>C</kbd> copy color</div></div>
    <div class="bar" role="toolbar" aria-label="Prism capture">
      <button data-a="area" title="Drag to select an area">${ICON.area}Area</button>
      <button data-a="element" title="Pick an element (Space)">${ICON.element}Element <kbd>␣</kbd></button>
      <button data-a="full" title="Full page (F)">${ICON.full}Full page <kbd>F</kbd></button>
      <button data-a="visible" title="Visible area (Enter)">${ICON.visible}Visible <kbd>↵</kbd></button>
      <button data-a="delay" title="Delay (T: 3s, 5s, 10s)">${ICON.delay}<span class="delay-label">Delay</span> <kbd>T</kbd></button>
      <span class="sep"></span>
      <button data-a="close" aria-label="Close" title="Close (Esc)"><kbd>esc</kbd></button>
    </div>
    <div class="hint">Drag to select · click an element · C copies color</div>
  </div>
  <div class="count mono" hidden></div>
  <div class="thumbs"></div>
  <div class="flash"></div>
</div>`;
  document.documentElement.append(host);

  const $ = <T extends Element>(s: string) => shadow.querySelector(s) as T;
  const stage = $<HTMLDivElement>('.stage');
  const frameCanvas = $<HTMLCanvasElement>('.frame');
  const dim = $<HTMLDivElement>('.dim');
  const sel = $<HTMLDivElement>('.sel');
  const size = $<HTMLSpanElement>('.size');
  const hl = $<HTMLDivElement>('.hl');
  const loupe = $<HTMLDivElement>('.loupe');
  const loupeCanvas = $<HTMLCanvasElement>('.loupe canvas');
  const loupeXY = $<HTMLSpanElement>('.loupe .xy');
  const loupeHex = $<HTMLElement>('.loupe .hex');
  const loupeChip = $<HTMLElement>('.loupe .chip');
  const loupePick = $<HTMLElement>('.loupe .pick');
  let pickTimer: ReturnType<typeof setTimeout> | undefined;
  const bar = $<HTMLDivElement>('.bar');
  const hint = $<HTMLDivElement>('.hint');
  const delayLabel = $<HTMLSpanElement>('.delay-label');
  const count = $<HTMLDivElement>('.count');
  const thumbs = $<HTMLDivElement>('.thumbs');
  const flash = $<HTMLDivElement>('.flash');

  let snapshot: ImageBitmap | undefined;
  // Sensitive spans on the page as it was snapshotted (viewport CSS px), scanned right after opening.
  let found: Promise<{ kind: SensitiveKind; rect: Rect }[]> = Promise.resolve([]);
  const viewport = (): Rect => ({ x: 0, y: 0, width: innerWidth, height: innerHeight });
  let scale = 1; // snapshot pixels per CSS pixel, read from the bitmap (never from devicePixelRatio)
  let open = false;
  let opened = false;
  let mode: 'area' | 'element' = 'area';
  let drag: { x0: number; y0: number; x: number; y: number } | null = null;
  let pointer = { x: innerWidth / 2, y: innerHeight / 2 };
  let hit: Hit | null = null;
  const ups: Element[] = []; // elements walked past with ↑, so ↓ can return
  let delayIndex = -1;
  let delayTimer: ReturnType<typeof setTimeout> | undefined;
  let hex = '';

  // ── open / close ────────────────────────────────────────────────────────────

  async function openOn(dataUrl: string, t0: number) {
    unmaskPasswords(); // the snapshot is taken; shown passwords can show again
    snapshot?.close();
    snapshot = await createImageBitmap(base64ToBlob(dataUrl));
    scale = snapshot.width / innerWidth;
    frameCanvas.width = snapshot.width;
    frameCanvas.height = snapshot.height;
    frameCanvas.getContext('2d')!.drawImage(snapshot, 0, 0);
    setMode('area');
    drag = null;
    sel.hidden = true;
    dim.hidden = false;
    delayIndex = -1;
    delayLabel.textContent = 'Delay';
    host.style.display = '';
    stage.hidden = false;
    open = true;
    void send({ to: 'bg', type: 'probe-frames' });
    const warm = opened;
    opened = true;
    requestAnimationFrame(() => requestAnimationFrame(() => send({ to: 'bg', type: 'overlay-painted', t0, warm })));
    // After the overlay is on screen, so scanning never delays it. The page under the frozen frame
    // hasn't moved, so these boxes match the snapshot.
    found = new Promise((r) => setTimeout(() => r(scanDocument(host, viewport())), 0));
  }

  function close() {
    pill(true);
    open = false;
    stage.hidden = true;
    loupe.hidden = true;
    hl.hidden = true;
    clearTimeout(delayTimer);
  }

  function setMode(m: typeof mode) {
    mode = m;
    stage.classList.toggle('element', m === 'element');
    bar.querySelector('[data-a="area"]')!.classList.toggle('on', m === 'area');
    bar.querySelector('[data-a="element"]')!.classList.toggle('on', m === 'element');
    hl.hidden = true;
    loupe.hidden = m !== 'area';
    hint.textContent = m === 'area' ? 'Drag to select · click an element · C copies color' : 'Click to capture · ⇧ whole scrolling box · ↑↓ parent / child';
    hit = null;
    ups.length = 0;
    if (m === 'element') {
      void updateHit();
    } else {
      updateLoupe();
    }
  }

  // ── capture ─────────────────────────────────────────────────────────────────

  async function crop(r: Rect): Promise<Blob> {
    const sx = Math.max(0, Math.round(r.x * scale));
    const sy = Math.max(0, Math.round(r.y * scale));
    const sw = Math.max(1, Math.min(snapshot!.width - sx, Math.round(r.width * scale)));
    const sh = Math.max(1, Math.min(snapshot!.height - sy, Math.round(r.height * scale)));
    const c = new OffscreenCanvas(sw, sh);
    c.getContext('2d')!.drawImage(snapshot!, sx, sy, sw, sh, 0, 0, sw, sh);
    return c.convertToBlob({ type: 'image/png' });
  }

  // Clipboard write starts inside the gesture with a promised blob, so activation survives slow work (R2).
  // `s` is the capture's scale: high-DPI captures are copied at screen size (prefs).
  function clipboardFor(blob: Promise<Blob>, s = scale) {
    return navigator.clipboard
      .write([new ClipboardItem({ 'image/png': blob.then((b) => forClipboard(b, s)) })])
      .then(() => ({ ok: true as const, error: '' }))
      .catch((e: unknown) => ({ ok: false as const, error: String(e) }));
  }

  // One path for every capture. With secrets on screen, Prism saves first so the clipboard gets the
  // version with them hidden; otherwise the original is copied at once and saved alongside.
  // `region` is read now, synchronously: the page under the frozen frame is still as captured.
  function deliver(kind: CaptureKind, original: Promise<Blob>, sensitive: Promise<Sensitive[]>, t0: number, detail = '', region?: Rect) {
    const m = meta(kind, scale, region);
    const save = Promise.all([original, sensitive]).then(async ([b, sens]) =>
      send<Saved>({ to: 'bg', type: 'save', dataUrl: await blobToDataUrl(b), meta: m, sensitive: sens }),
    );
    const toCopy = Promise.all([original, sensitive]).then(([b, sens]) =>
      sens.some((x) => AUTO_BLUR.includes(x.kind)) ? save.then((sv) => base64ToBlob(sv.dataUrl)) : b,
    );
    const copied = clipboardFor(toCopy);
    void (async () => {
      const c = await copied;
      const ms = Math.round(performance.now() - t0);
      const saved = await save;
      shutter();
      if (!saved.flowStep) thumb(saved.dataUrl, saved.id, c.ok, saved.hidden); // in a flow the pill shows it
      const extra = saved.hidden ? ` · ${saved.hidden} hidden` : '';
      void send({ to: 'bg', type: 'log', entry: { spike: 'clipboard', ok: c.ok, ms, detail: `${kind}${detail ? ` · ${detail}` : ''}${extra}${saved.flowStep ? ` · step ${saved.flowStep}` : ''}${c.ok ? '' : ` · ${c.error}`}`, url: location.href } });
    })();
  }

  const inRegion = (r: Rect) => found.then((f) => toImage(f, r, scale));

  function captureRect(kind: CaptureKind, r: Rect) {
    const t0 = performance.now();
    const blob = crop(r);
    close();
    if (kind === 'area') void browser.storage.local.set({ [LAST_AREA_KEY]: { ...r, viewportWidth: innerWidth } });
    deliver(kind, blob, inRegion(r), t0, `${Math.round(r.width)}×${Math.round(r.height)} at ${Math.round(r.x)},${Math.round(r.y)} @${scale}x`, r);
  }

  function captureVisible() {
    captureRect('visible', { x: 0, y: 0, width: innerWidth, height: innerHeight });
  }

  function captureFullPage(target: ScrollTarget = 'page') {
    const t0 = performance.now();
    let resolveBlob!: (b: Blob) => void;
    let rejectBlob!: (e: unknown) => void;
    const blob = new Promise<Blob>((res, rej) => {
      resolveBlob = res;
      rejectBlob = rej;
    });
    const copied = clipboardFor(blob);
    close();
    (async () => {
      try {
        const kind = target === 'box' ? 'scroll' : 'full-page';
        // The whole page or box is in the picture, so its first heading names it.
        const root = target === 'box' && scrollBox ? scrollBox : document;
        const saved = await send<Saved & { error?: string }>({ to: 'bg', type: 'full-page', meta: meta(kind, scale, undefined, root), target });
        if (saved.error) throw new Error(saved.error);
        resolveBlob(base64ToBlob(saved.dataUrl));
        const c = await copied;
        shutter();
        if (!saved.flowStep) thumb(saved.dataUrl, saved.id, c.ok, saved.hidden);
        const extra = saved.hidden ? ` · ${saved.hidden} hidden` : '';
        void send({ to: 'bg', type: 'log', entry: { spike: 'clipboard', ok: c.ok, ms: Math.round(performance.now() - t0), detail: `${kind}${extra}${c.ok ? '' : ` · ${c.error}`}`, url: location.href } });
      } catch (e) {
        rejectBlob(e);
        void send({ to: 'bg', type: 'log', entry: { spike: 'clipboard', ok: false, detail: `full-page failed: ${String(e)}`, url: location.href } });
      }
    })();
  }

  // Delay captures the live page after a countdown (for menus that only open on interaction).
  function armDelay() {
    delayIndex = (delayIndex + 1) % DELAYS.length;
    const seconds = DELAYS[delayIndex]!;
    delayLabel.textContent = `${seconds}s`;
    clearTimeout(delayTimer);
    delayTimer = setTimeout(() => void runDelay(seconds), 700);
  }

  async function runDelay(seconds: number) {
    close();
    for (let s = seconds; s > 0; s--) {
      count.hidden = false;
      count.textContent = String(s);
      await sleep(1000);
    }
    count.hidden = true;
    window.__prismFlowFlush?.();
    pill(false);
    maskPasswords();
    await twoFrames();
    const t0 = performance.now();
    const dataUrl = await send<string>({ to: 'bg', type: 'capture-visible' });
    unmaskPasswords();
    pill(true);
    const bmp = await createImageBitmap(base64ToBlob(dataUrl));
    scale = bmp.width / innerWidth;
    bmp.close();
    found = Promise.resolve(scanDocument(host, viewport()));
    deliver('delayed', Promise.resolve(base64ToBlob(dataUrl)), inRegion(viewport()), t0, `${seconds}s`, viewport());
  }

  async function repeatOn(dataUrl: string) {
    unmaskPasswords();
    snapshot?.close();
    snapshot = await createImageBitmap(base64ToBlob(dataUrl));
    scale = snapshot.width / innerWidth;
    found = Promise.resolve(scanDocument(host, viewport()));
    const stored = (await browser.storage.local.get(LAST_AREA_KEY))[LAST_AREA_KEY] as (Rect & { viewportWidth: number }) | undefined;
    const r = stored && stored.viewportWidth === innerWidth ? stored : viewport();
    const t0 = performance.now();
    deliver('repeat', crop(r), inRegion(r), t0, stored ? 'last area' : 'no last area, visible', r);
    pill(true);
  }

  // A flow step (SPEC §7): the visible page, no overlay, no clipboard, no thumbnail; the pill confirms.
  async function stepOn(dataUrl: string) {
    unmaskPasswords();
    const bmp = await createImageBitmap(base64ToBlob(dataUrl));
    scale = bmp.width / innerWidth;
    bmp.close();
    found = Promise.resolve(scanDocument(host, viewport()));
    const t0 = performance.now();
    const m = meta('visible', scale, viewport());
    const sensitive = await inRegion(viewport());
    pill(true);
    const saved = await send<Saved>({ to: 'bg', type: 'save', dataUrl, meta: m, sensitive });
    void send({ to: 'bg', type: 'log', entry: { spike: 'clipboard', ok: true, ms: Math.round(performance.now() - t0), detail: `flow step ${saved.flowStep ?? '?'}${saved.hidden ? ` · ${saved.hidden} hidden` : ''}`, url: location.href } });
  }

  function shutter() {
    flash.classList.remove('on');
    void flash.offsetWidth;
    flash.classList.add('on');
  }

  // ── area mode: drag, snap, loupe ────────────────────────────────────────────

  // Pull a point onto nearby element edges, like Figma. Hold Alt to turn it off.
  function snap(x: number, y: number, off: boolean) {
    if (off) return { x, y, snapped: false };
    let bx = x;
    let by = y;
    let dx = SNAP_PX + 1;
    let dy = SNAP_PX + 1;
    // Probe around the pointer too: an edge 3 px away belongs to an element the pointer isn't over.
    const near = new Set<Element>();
    for (const [ox, oy] of [[0, 0], [-SNAP_PX, 0], [SNAP_PX, 0], [0, -SNAP_PX], [0, SNAP_PX]] as const) {
      for (const el of document.elementsFromPoint(x + ox, y + oy).slice(0, 6)) near.add(el);
    }
    for (const el of near) {
      if (el === host || el === document.documentElement || el === document.body) continue;
      const r = el.getBoundingClientRect();
      for (const ex of [r.left, r.right]) if (Math.abs(ex - x) < dx) (dx = Math.abs(ex - x)), (bx = ex);
      for (const ey of [r.top, r.bottom]) if (Math.abs(ey - y) < dy) (dy = Math.abs(ey - y)), (by = ey);
    }
    const sx = dx <= SNAP_PX;
    const sy = dy <= SNAP_PX;
    return { x: sx ? bx : x, y: sy ? by : y, snapped: sx || sy };
  }

  const norm = (d: NonNullable<typeof drag>): Rect => ({
    x: Math.min(d.x0, d.x),
    y: Math.min(d.y0, d.y),
    width: Math.abs(d.x - d.x0),
    height: Math.abs(d.y - d.y0),
  });

  function drawSel(snapped: boolean) {
    const r = norm(drag!);
    sel.hidden = false;
    dim.hidden = true;
    Object.assign(sel.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
    size.textContent = `${Math.round(r.width * scale)} × ${Math.round(r.height * scale)}`;
    sel.classList.toggle('snap', snapped);
  }

  function updateLoupe() {
    if (mode !== 'area' || !snapshot) return;
    const ctx = loupeCanvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    const px = Math.round(pointer.x * scale);
    const py = Math.round(pointer.y * scale);
    ctx.fillStyle = '#0E0E12';
    ctx.fillRect(0, 0, 15, 15);
    ctx.drawImage(snapshot, px - 7, py - 7, 15, 15, 0, 0, 15, 15);
    const [r, g, b] = ctx.getImageData(7, 7, 1, 1).data;
    hex = `#${[r, g, b].map((v) => v!.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
    loupeHex.textContent = hex;
    loupeChip.style.background = hex;
    loupeXY.textContent = `${Math.round(pointer.x)}, ${Math.round(pointer.y)}`;
    const left = pointer.x + 24 + 120 > innerWidth ? pointer.x - 24 - 120 : pointer.x + 24;
    const top = pointer.y + 24 + 176 > innerHeight ? pointer.y - 24 - 176 : pointer.y + 24; // magnifier + colour + "C copy"
    Object.assign(loupe.style, { left: `${left}px`, top: `${top}px` });
    loupe.hidden = false;
  }

  // ── element mode ────────────────────────────────────────────────────────────

  let hitSeq = 0;
  async function updateHit() {
    const seq = ++hitSeq;
    const h = await hitAt(pointer.x, pointer.y, host);
    if (seq !== hitSeq || mode !== 'element') return;
    ups.length = 0;
    showHit(h);
  }

  // The nearest ancestor that scrolls vertically (chat panels, tables, code blocks).
  function scrollBoxOf(el: Element | null): HTMLElement | null {
    for (let e = el; e && e !== document.documentElement && e !== document.body; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (/(auto|scroll|overlay)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4) return e as HTMLElement;
    }
    return null;
  }

  let shift = false;
  let box: HTMLElement | null = null; // scrolling box around the current hit, if any

  // Holding Shift turns the highlight into the whole scrolling box.
  function showHit(h: Hit | null) {
    hit = h;
    box = scrollBoxOf(h?.el ?? null);
    if (!h) {
      hl.hidden = true;
      return;
    }
    const shown = shift && box ? rectHit(box) : h;
    hl.hidden = false;
    hl.classList.toggle('box', shift && !!box);
    Object.assign(hl.style, { left: `${shown.rect.x}px`, top: `${shown.rect.y}px`, width: `${shown.rect.width}px`, height: `${shown.rect.height}px` });
    (hl.firstElementChild as HTMLElement).textContent =
      shift && box ? `⇅ Whole scrolling box · ${box.scrollHeight} px tall` : box ? `${shown.label} · ⇧ whole scrolling box` : shown.label;
  }

  function captureBox(b: HTMLElement) {
    scrollBox = b;
    captureFullPage('box');
  }

  // ── events ──────────────────────────────────────────────────────────────────

  stage.addEventListener('pointerdown', (e) => {
    if ((e.target as Element).closest('.bar, .hint')) return;
    e.preventDefault();
    if (e.button === 2) return close();
    if (e.button !== 0) return;
    if (mode === 'element') {
      if (e.shiftKey && box) return captureBox(box);
      return void (hit && captureRect('element', hit.rect));
    }
    const p = snap(e.clientX, e.clientY, e.altKey);
    drag = { x0: p.x, y0: p.y, x: p.x, y: p.y };
    stage.setPointerCapture(e.pointerId);
  });

  let rafPending = false;
  stage.addEventListener('pointermove', (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      if (mode === 'element') return void updateHit();
      if (drag) {
        const p = snap(pointer.x, pointer.y, e.altKey);
        drag.x = p.x;
        drag.y = p.y;
        if (Math.abs(drag.x - drag.x0) >= CLICK_PX || Math.abs(drag.y - drag.y0) >= CLICK_PX) drawSel(p.snapped);
      }
      updateLoupe();
    });
  });

  stage.addEventListener('pointerup', async (e) => {
    if (!drag) return;
    const d = { ...drag, x: drag.x, y: drag.y };
    drag = null;
    const r = norm(d);
    if (r.width < CLICK_PX && r.height < CLICK_PX) {
      // A click in area mode captures the element under the pointer.
      const h = await hitAt(e.clientX, e.clientY, host);
      const b = e.shiftKey ? scrollBoxOf(h?.el ?? null) : null;
      if (b) captureBox(b);
      else if (h) captureRect('element', h.rect);
      return;
    }
    captureRect('area', r);
  });

  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });

  bar.addEventListener('click', (e) => {
    const a = (e.target as Element).closest('button')?.dataset.a;
    if (a === 'area') setMode('area');
    if (a === 'element') setMode('element');
    if (a === 'full') captureFullPage();
    if (a === 'visible') captureVisible();
    if (a === 'delay') armDelay();
    if (a === 'close') close();
  });

  window.addEventListener(
    'keydown',
    (e) => {
      if (!open) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const handled = (() => {
        switch (k) {
          case 'Escape':
            if (drag) {
              drag = null;
              sel.hidden = true;
              dim.hidden = false;
            } else close();
            return true;
          case ' ':
            setMode(mode === 'area' ? 'element' : 'area');
            return true;
          case 'Enter':
            if (mode === 'element' && e.shiftKey && box) captureBox(box);
            else if (mode === 'element' && hit) captureRect('element', hit.rect);
            else captureVisible();
            return true;
          case 'f':
            captureFullPage();
            return true;
          case 't':
            armDelay();
            return true;
          case 'c':
            // Copies the colour under the cursor and says so; the overlay stays open for more.
            if (mode === 'area' && hex) {
              const picked = hex;
              void navigator.clipboard.writeText(picked).then(() => {
                loupePick.classList.add('done');
                loupePick.textContent = `Copied ${picked} ✓`;
                clearTimeout(pickTimer);
                pickTimer = setTimeout(() => {
                  loupePick.classList.remove('done');
                  loupePick.innerHTML = '<kbd>C</kbd> copy color';
                }, 1400);
              });
            }
            return true;
          case 'ArrowUp': {
            const el = hit?.el;
            if (mode === 'element' && el?.parentElement && el.parentElement !== document.documentElement) {
              ups.push(el);
              showHit(rectHit(el.parentElement));
            }
            return true;
          }
          case 'ArrowDown':
            if (mode === 'element' && ups.length) showHit(rectHit(ups.pop()!));
            return true;
        }
        return ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(k);
      })();
      if (handled) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );

  const onShift = (e: KeyboardEvent) => {
    if (e.key !== 'Shift' || !open || mode !== 'element') return;
    shift = e.type === 'keydown';
    showHit(hit);
  };
  window.addEventListener('keydown', onShift, true);
  window.addEventListener('keyup', onShift, true);
  stage.addEventListener('pointermove', (e) => {
    if (e.shiftKey !== shift && mode === 'element') {
      shift = e.shiftKey;
      showHit(hit);
    }
  });

  window.addEventListener('resize', () => open && close());

  // ── viewer ──────────────────────────────────────────────────────────────────
  // A click on a thumbnail shows the capture large, on this page: just for looking.

  // `zoom` multiplies the size that fits the window: 1 fits, 2 is twice that.
  type Viewer = { el: HTMLElement; id: string; zoom: number; layout: () => void };
  type Point = { x: number; y: number }; // in the window, like clientX / clientY
  const CLICK_ZOOM = 2;
  const KEY_ZOOM = 1.25;
  const DRAG_START = 4; // px the pointer moves before a press counts as a drag, not a click

  let viewer: Viewer | null = null;

  function openViewer(blob: Blob, id: string, imageScale: number) {
    closeViewer();
    const el = createViewerElement();
    const scroll = el.querySelector<HTMLDivElement>('.scroll')!;
    const canvas = el.querySelector('canvas')!;
    const v: Viewer = { el, id, zoom: 1, layout: () => fitToWindow(canvas, imageScale, v.zoom) };

    void drawImage(canvas, blob).then(v.layout);
    listenToViewer(el, scroll);
    const wasDragged = dragToMove(canvas, scroll);
    canvas.addEventListener('click', (e) => {
      if (!wasDragged()) zoomTo(v.zoom > 1 ? 1 : CLICK_ZOOM, { x: e.clientX, y: e.clientY });
    });

    viewer = v;
    thumbs.after(el);
    scroll.focus(); // so the arrow keys and Page Down scroll it
  }

  function createViewerElement() {
    const el = document.createElement('div');
    el.className = 'viewer';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Screenshot');
    el.innerHTML = `<div class="scroll" tabindex="0"><canvas></canvas></div>
<div class="tools"><button class="zoom" data-v="reset" title="Reset zoom (0)">100%</button><button data-v="edit">Edit <kbd>E</kbd></button><button data-v="close">Close <kbd>esc</kbd></button></div>`;
    return el;
  }

  // A canvas, not an <img>: page CSP can block blob: and data: images.
  async function drawImage(canvas: HTMLCanvasElement, blob: Blob) {
    const bmp = await createImageBitmap(blob);
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d')!.drawImage(bmp, 0, 0);
    bmp.close();
  }

  function fitToWindow(canvas: HTMLCanvasElement, imageScale: number, zoom: number) {
    const image = { width: canvas.width / imageScale, height: canvas.height / imageScale };
    const room = { width: innerWidth - 48, height: innerHeight - 112 }; // minus the .scroll padding
    const fit = fitScale(image, room);
    canvas.style.width = `${image.width * fit * zoom}px`;
    canvas.style.height = `${image.height * fit * zoom}px`;
  }

  // Resizes the image, then scrolls so the spot at `point` is back under it.
  function zoomTo(zoom: number, point: Point = { x: innerWidth / 2, y: innerHeight / 2 }) {
    if (!viewer) return;
    const scroll = viewer.el.querySelector<HTMLDivElement>('.scroll')!;
    const canvas = viewer.el.querySelector('canvas')!;
    const before = canvas.getBoundingClientRect();
    // Where the spot is in the image, from 0 (left, top) to 1 (right, bottom).
    const spot = { x: (point.x - before.left) / before.width, y: (point.y - before.top) / before.height };

    viewer.zoom = clampZoom(zoom);
    viewer.layout();
    viewer.el.classList.toggle('zoomed', viewer.zoom > 1);
    viewer.el.querySelector('.zoom')!.textContent = `${Math.round(viewer.zoom * 100)}%`;

    const after = canvas.getBoundingClientRect();
    scroll.scrollLeft += after.left + spot.x * after.width - point.x;
    scroll.scrollTop += after.top + spot.y * after.height - point.y;
  }

  // Drag the image to move around it. Returns whether the last press was a drag: the browser sends
  // a click after a drag too, and that one must not zoom.
  function dragToMove(canvas: HTMLCanvasElement, scroll: HTMLElement) {
    let from: { x: number; y: number; left: number; top: number } | null = null;
    let dragged = false;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragged = false;
      from = { x: e.clientX, y: e.clientY, left: scroll.scrollLeft, top: scroll.scrollTop };
      canvas.setPointerCapture(e.pointerId); // keeps following outside the image
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!from) return;
      const dx = e.clientX - from.x;
      const dy = e.clientY - from.y;
      if (!dragged && Math.hypot(dx, dy) < DRAG_START) return;
      dragged = true;
      canvas.classList.add('dragging');
      scroll.scrollLeft = from.left - dx;
      scroll.scrollTop = from.top - dy;
    });
    const stop = () => {
      from = null;
      canvas.classList.remove('dragging');
    };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    return () => dragged;
  }

  function listenToViewer(el: HTMLElement, scroll: HTMLElement) {
    el.addEventListener('click', (e) => {
      const action = (e.target as Element).closest('button')?.dataset.v;
      const clickedOutside = e.target === scroll;
      if (action === 'edit') editViewed();
      else if (action === 'reset') zoomTo(1);
      else if (action === 'close' || clickedOutside) closeViewer();
    });
    // The page behind stays where it is.
    const keepPageStill = (e: WheelEvent) => {
      const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const canScroll = sideways ? scroll.scrollWidth > scroll.clientWidth : scroll.scrollHeight > scroll.clientHeight;
      if (!canScroll) e.preventDefault();
    };
    el.addEventListener('wheel', keepPageStill, { passive: false });
  }

  function closeViewer() {
    viewer?.el.remove();
    viewer = null;
  }

  function editViewed() {
    if (viewer) void send({ to: 'bg', type: 'open-capture', id: viewer.id });
    closeViewer();
  }

  window.addEventListener('resize', () => viewer?.layout());

  // Registered before the thumbnail keys below, so Esc closes the viewer first.
  window.addEventListener(
    'keydown',
    (e) => {
      if (!viewer || open || e.metaKey || e.ctrlKey || e.altKey) return;
      e.stopImmediatePropagation(); // the page's own shortcuts stay quiet
      if (e.key === 'Escape') closeViewer();
      else if (e.key.toLowerCase() === 'e') editViewed();
      else if (e.key === '+' || e.key === '=') zoomTo(viewer.zoom * KEY_ZOOM);
      else if (e.key === '-') zoomTo(viewer.zoom / KEY_ZOOM);
      else if (e.key === '0') zoomTo(1);
      else if (e.key === 'Tab') {
        // Focus stays inside the viewer.
        const stops = [...viewer.el.querySelectorAll<HTMLElement>('.scroll, button')];
        const at = stops.indexOf(shadow.activeElement as HTMLElement);
        stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]!.focus();
      } else return;
      e.preventDefault();
    },
    true,
  );

  // Right after a capture, while its thumbnail is up: E edits it, L opens the Library, Esc dismisses.
  // Never while the overlay is open or while you're typing in the page.
  const typing = () => {
    const a = document.activeElement as HTMLElement | null;
    return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  };
  window.addEventListener(
    'keydown',
    (e) => {
      const latest = thumbs.lastElementChild as HTMLElement | null;
      if (open || !latest || typing() || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'e') void send({ to: 'bg', type: 'open-capture', id: latest.dataset.id! });
      else if (k === 'l') void send({ to: 'bg', type: 'open-library' });
      else if (e.key === 'Escape') [...thumbs.children].forEach(dismiss);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (k !== 'escape') thumbs.replaceChildren();
    },
    true,
  );

  // ── thumbnails ──────────────────────────────────────────────────────────────

  // Slide away, then remove. (Before a capture they go instantly instead: see prepare-capture.)
  function dismiss(el: Element) {
    el.classList.add('out');
    setTimeout(() => el.remove(), 130);
  }

  function thumb(dataUrl: string, id: string, copied: boolean, hidden = 0) {
    while (thumbs.children.length >= MAX_THUMBS) thumbs.firstElementChild!.remove();
    const el = document.createElement('div');
    el.className = 'thumb';
    el.innerHTML = `<canvas></canvas>
<p class="status${copied ? '' : ' fail'}"><b>${copied ? (hidden ? 'Copied.' : 'Copied. Paste anywhere.') : 'Not copied.'}</b>${hidden ? ` ${hidden} secret${hidden === 1 ? '' : 's'} hidden.` : ''}</p>
<div class="actions">
  <button data-t="copy">Copy</button><button data-t="edit">Edit <kbd>E</kbd></button><button data-t="save">Save</button>
  <button class="more" data-t="more" aria-label="More">⋯</button>
  <div class="menu" hidden><button data-t="text">Copy text</button><button data-t="env">Copy environment</button><button data-t="library">Open Library <kbd>L</kbd></button><button data-t="delete">Delete</button></div>
</div>`;
    const blob = base64ToBlob(dataUrl);
    const thumbScale = scale; // this capture's scale, for later Copy clicks
    const canvas = el.querySelector('canvas')!;
    void createImageBitmap(blob).then((bmp) => {
      // Cover-fit from the top, like a scrolled preview.
      const w = 232 * devicePixelRatio;
      const h = 132 * devicePixelRatio;
      canvas.width = w;
      canvas.height = h;
      const s = Math.max(w / bmp.width, h / bmp.height);
      canvas.getContext('2d')!.drawImage(bmp, (w - bmp.width * s) / 2, 0, bmp.width * s, bmp.height * s);
      bmp.close();
    });
    canvas.draggable = true;
    canvas.title = 'Click to view, drag to share';
    canvas.addEventListener('dragstart', (e) => {
      e.dataTransfer!.setData('DownloadURL', `image/png:prism-${Date.now()}.png:${dataUrl}`);
      e.dataTransfer!.effectAllowed = 'copy';
    });
    const status = el.querySelector('.status')!;
    const menu = el.querySelector<HTMLDivElement>('.menu')!;
    el.addEventListener('click', async (e) => {
      const t = (e.target as Element).closest('button')?.dataset.t;
      if (t !== 'more') menu.hidden = true;
      if (t === 'copy') {
        const c = await clipboardFor(Promise.resolve(blob), thumbScale);
        status.className = `status${c.ok ? '' : ' fail'}`;
        status.innerHTML = `<b>${c.ok ? 'Copied. Paste anywhere.' : 'Not copied.'}</b>`;
      }
      if (e.target === canvas) openViewer(blob, id, thumbScale);
      if (t === 'edit') void send({ to: 'bg', type: 'open-capture', id });
      if (t === 'save') void send({ to: 'bg', type: 'download', id, dataUrl });
      if (t === 'more') menu.hidden = !menu.hidden;
      if (t === 'env') {
        const v = env();
        await navigator.clipboard.writeText(`${v.browser} · ${v.os} · ${v.viewport.join('×')} @${v.dpr}x · ${location.href} · ${new Date().toISOString()}`);
        status.innerHTML = '<b>Environment copied.</b>';
      }
      if (t === 'library') void send({ to: 'bg', type: 'open-library' });
      if (t === 'text') {
        // Reads the text now if background OCR hasn't reached this capture yet.
        status.innerHTML = '<b>Reading text…</b>';
        const r = await send<{ text?: string }>({ to: 'bg', type: 'ocr-now', id });
        if (r?.text) await navigator.clipboard.writeText(r.text);
        status.innerHTML = `<b>${r?.text ? 'Text copied.' : 'No text found.'}</b>`;
      }
      if (t === 'delete') {
        void send({ to: 'bg', type: 'trash', id });
        el.remove();
      }
    });
    let timer = setTimeout(() => dismiss(el), THUMB_MS);
    el.addEventListener('mouseenter', () => clearTimeout(timer));
    el.addEventListener('mouseleave', () => (timer = setTimeout(() => dismiss(el), THUMB_MS)));
    el.dataset.id = id;
    thumbs.append(el);
  }

  // ── full page helpers (driven by the background) ────────────────────────────

  // One scroller for both targets: the page, or the scrolling box the user picked.
  let hiddenFixed: { el: HTMLElement; value: string; priority: string }[] = [];
  let restoreY = 0;
  let restoreBehavior = '';
  let scrollBox: HTMLElement | null = null; // set when a box capture starts
  let active: { target: ScrollTarget; el: HTMLElement } | null = null;

  const scrollerOf = (target: ScrollTarget) => (target === 'box' && scrollBox ? scrollBox : document.documentElement);
  const getY = () => (active?.target === 'box' ? active.el.scrollTop : scrollY);
  const setY = (y: number) => (active?.target === 'box' ? (active.el.scrollTop = y) : scrollTo(0, y));

  async function fpPrepare(target: ScrollTarget): Promise<PageMetrics> {
    host.style.display = 'none';
    pill(false);
    await twoFrames();
    const el = scrollerOf(target);
    active = { target: el === document.documentElement ? 'page' : 'box', el };
    restoreY = getY();
    restoreBehavior = el.style.scrollBehavior;
    el.style.scrollBehavior = 'auto';
    maskPasswords();
    const lazy = [...document.querySelectorAll<HTMLImageElement>('img[loading="lazy"]')];
    lazy.forEach((img) => (img.loading = 'eager'));
    await Promise.race([Promise.allSettled(lazy.map((img) => img.decode())), sleep(1500)]);
    if (active.target === 'box') {
      // The box's client area (inside borders, without its scrollbar).
      const r = el.getBoundingClientRect();
      const clip = { x: r.left + el.clientLeft, y: r.top + el.clientTop, width: el.clientWidth, height: el.clientHeight };
      // Sensitive spans in the box's content coordinates (scroll position 0 = top of the stitched image).
      const boxFound = scanDocument(host, undefined, el).map((f) => ({ ...f, rect: { ...f.rect, x: f.rect.x - clip.x, y: f.rect.y - clip.y + el.scrollTop } }));
      return {
        scrollHeight: el.scrollHeight,
        viewportHeight: el.clientHeight,
        viewportWidth: innerWidth,
        tabHeight: innerHeight,
        clip,
        dpr: devicePixelRatio,
        scrollY: el.scrollTop,
        found: boxFound,
      };
    }
    return {
      scrollHeight: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
      viewportHeight: innerHeight,
      viewportWidth: innerWidth,
      tabHeight: innerHeight,
      clip: { x: 0, y: 0, width: innerWidth, height: innerHeight },
      dpr: devicePixelRatio,
      scrollY,
      // In page coordinates (top of the page = top of the stitched image).
      found: scanDocument(host).map((f) => ({ ...f, rect: { ...f.rect, y: f.rect.y + scrollY } })),
    };
  }

  async function fpScroll(y: number, index: number): Promise<number> {
    setY(y);
    // After the first screen, fixed and sticky elements would repeat on every frame.
    if (index === 1) {
      const scope = active?.target === 'box' ? active.el : document.body;
      const candidates = [...scope.querySelectorAll<HTMLElement>('*'), ...(scope === document.body ? [] : document.body.querySelectorAll<HTMLElement>('*'))];
      for (const el of new Set(candidates)) {
        const pos = getComputedStyle(el).position;
        // Inside a box only its own sticky rows repeat; fixed elements anywhere could overlap it.
        if (pos === 'fixed' || (pos === 'sticky' && scope.contains(el))) {
          hiddenFixed.push({ el, value: el.style.getPropertyValue('visibility'), priority: el.style.getPropertyPriority('visibility') });
          el.style.setProperty('visibility', 'hidden', 'important');
        }
      }
    }
    await twoFrames();
    await sleep(60);
    return getY();
  }

  function fpRestore() {
    unmaskPasswords();
    pill(true);
    hiddenFixed.forEach(({ el, value, priority }) => el.style.setProperty('visibility', value, priority));
    hiddenFixed = [];
    setY(restoreY);
    if (active) active.el.style.scrollBehavior = restoreBehavior;
    active = null;
    host.style.display = '';
  }

  // ── background messages ─────────────────────────────────────────────────────

  browser.runtime.onMessage.addListener((msg: ToOverlay, _sender, sendResponse) => {
    switch (msg.type) {
      case 'open':
        openOn(msg.snapshot, msg.t0).then(() => {
          sendResponse(true);
          if (msg.then === 'visible') captureVisible();
          if (msg.then === 'full') captureFullPage();
        });
        return true;
      case 'repeat':
        repeatOn(msg.snapshot).then(() => sendResponse(true));
        return true;
      case 'step':
        stepOn(msg.snapshot).then(() => sendResponse(true));
        return true;
      case 'prepare-capture':
        // Prism must never appear in its own captures, and shown passwords never in anyone's.
        // A recording flow records any typing still in progress before the snapshot.
        close();
        closeViewer();
        window.__prismFlowFlush?.();
        pill(false);
        maskPasswords();
        thumbs.replaceChildren();
        twoFrames().then(() => sendResponse(true));
        return true;
      case 'fp-prepare':
        fpPrepare(msg.target).then(sendResponse);
        return true;
      case 'fp-scroll':
        fpScroll(msg.y, msg.index).then(sendResponse);
        return true;
      case 'fp-restore':
        fpRestore();
        sendResponse(true);
        return;
      case 'dev-saved': {
        // DevTools was open: say what was kept with this capture, on its thumbnail.
        const el = thumbs.querySelector<HTMLElement>(`.thumb[data-id="${msg.id}"] .status`);
        if (!el) return;
        const { errors, failed } = msg.counts;
        const bad = [errors && `${errors} error${errors === 1 ? '' : 's'}`, failed && `${failed} failed`].filter(Boolean).join(' · ');
        el.insertAdjacentHTML('beforeend', `<span class="dev${bad ? ' bad' : ''}" title="Console and network kept with this capture">Console + network${bad ? ` · ${bad}` : ' kept'}</span>`);
        return;
      }
    }
  });
}
