import type { PageMetrics, Saved, ScrollTarget, SpikeEntry, ToBackground, ToOffscreen, ToOverlay } from '@/lib/messages';
import { addLog, getBlob, listLog } from '@/lib/store';
import { blobToDataUrl, dataUrlToBlob, Stitcher } from '@/lib/image';
import { fileName, getCapture, latestCapture, listCaptures, purgeTrash, saveCapture, trashCapture, type CaptureMeta } from '@/lib/captures';
import { saveImage } from '@/lib/download';
import { applyAutoRedact } from '@/lib/redact-apply';
import { toImage, type Sensitive } from '@/lib/redact';
import { allText, hideBlurred, type OcrLines } from '@/lib/livetext';

// captureVisibleTab is limited to 2 calls/second (MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND).
const CAPTURE_INTERVAL_MS = 510;

let lastCaptureAt = 0;

export default defineBackground(() => {
  browser.commands.onCommand.addListener((command, tab) => {
    if (!tab?.id) return;
    if (command === 'open-overlay') openOverlay(tab, Date.now());
    if (command === 'repeat-capture') repeatLastArea(tab);
  });

  // The Library has no default shortcut (Chrome allows 4; SPEC §15.2), so it lives on the icon's menu.
  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({ id: 'open-library', title: 'Open Library', contexts: ['action'] });
  });
  browser.contextMenus.onClicked.addListener((info) => info.menuItemId === 'open-library' && openLibrary());
  browser.commands.onCommand.addListener((command) => command === 'open-library' && openLibrary());

  // Trash empties itself after 30 days.
  void purgeTrash();

  // Automated test build only: lets the harness do what the shortcut would (no human to press it).
  if (import.meta.env.MODE === 'test') {
    Object.assign(globalThis, { __prismTest: { openOverlay, repeatLastArea, listLog, latestCapture, store } });
  }

  browser.runtime.onMessage.addListener((msg: ToBackground, sender, sendResponse) => {
    if (msg.to !== 'bg') return;
    handle(msg, sender).then(sendResponse, (e) => sendResponse({ error: String(e?.message ?? e) }));
    return true;
  });
});

const log = (entry: Omit<SpikeEntry, 'id' | 'at'>) => addLog(entry);

const openLibrary = () => browser.tabs.create({ url: browser.runtime.getURL('/library.html') });

// Every capture is saved (secrets hidden as removable **** layers, original untouched), then read by
// OCR in the background so it becomes searchable. Returns what to copy.
async function store(blob: Blob, meta: CaptureMeta, sensitive: Sensitive[] = []) {
  const { rendered, edit, hidden } = await applyAutoRedact(blob, sensitive);
  const capture = await saveCapture(blob, meta, { edit, sensitive, rendered });
  void indexCaptures([capture.id]);
  return { capture, rendered, hidden };
}

async function indexCaptures(ids?: string[]) {
  const todo = ids ?? (await listCaptures()).filter((c) => !c.ocrLines && !c.deletedAt).map((c) => c.id);
  if (!todo.length) return;
  await ensureOffscreen();
  await browser.runtime.sendMessage({ to: 'offscreen', type: 'ocr', ids: todo } satisfies ToOffscreen);
}

const sendToTab = <T = unknown>(tabId: number, msg: ToOverlay) =>
  browser.tabs.sendMessage(tabId, msg, { frameId: 0 }) as Promise<T>;

// Hides Prism's own thumbnails before a capture; no-op when Prism isn't in the page yet.
async function prepareTab(tabId: number) {
  try {
    await sendToTab(tabId, { type: 'prepare-capture' });
  } catch {
    // not injected
  }
}

async function captureVisible(windowId: number): Promise<string> {
  const wait = lastCaptureAt + CAPTURE_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCaptureAt = Date.now();
  return browser.tabs.captureVisibleTab(windowId, { format: 'png' });
}

// Frozen frame (SPEC §5.1): snapshot first, then the overlay is drawn on top of that still image.
async function openOverlay(tab: Browser.tabs.Tab, t0: number, then?: 'visible' | 'full') {
  try {
    // Inject first: prepare-capture hides Prism's thumbnails and masks shown passwords before the snapshot.
    await browser.scripting.executeScript({ target: { tabId: tab.id! }, files: ['/overlay.js'] });
    await prepareTab(tab.id!);
    const snapshot = await captureVisible(tab.windowId!);
    await sendToTab(tab.id!, { type: 'open', snapshot, t0, then });
  } catch (e) {
    await log({ spike: 'latency', ok: false, detail: `Could not open on this page: ${String(e)}`, url: tab.url });
  }
}

async function repeatLastArea(tab: Browser.tabs.Tab) {
  try {
    await browser.scripting.executeScript({ target: { tabId: tab.id! }, files: ['/overlay.js'] });
    await prepareTab(tab.id!);
    const snapshot = await captureVisible(tab.windowId!);
    await sendToTab(tab.id!, { type: 'repeat', snapshot });
  } catch (e) {
    await log({ spike: 'area', ok: false, detail: `Repeat failed: ${String(e)}`, url: tab.url });
  }
}

async function handle(msg: ToBackground, sender: Browser.runtime.MessageSender) {
  const tab = sender.tab ?? ({} as Browser.tabs.Tab); // extension pages (Library) have no tab
  switch (msg.type) {
    case 'overlay-painted': {
      const ms = Date.now() - msg.t0;
      await log({ spike: 'latency', ok: ms < 150, ms, detail: msg.warm ? 'overlay already injected' : 'first injection', url: tab.url });
      return;
    }
    case 'save': {
      const { capture, rendered, hidden } = await store(await dataUrlToBlob(msg.dataUrl), msg.meta, msg.sensitive);
      return { id: capture.id, dataUrl: hidden ? await blobToDataUrl(rendered) : msg.dataUrl, ms: 0, hidden } satisfies Saved;
    }
    case 'capture-visible':
      return captureVisible(tab.windowId!);
    case 'full-page':
      return fullPage(tab, msg.meta, msg.target);
    case 'probe-frames':
      return probeFrames(tab.id!);
    case 'log':
      return log(msg.entry);
    case 'open-capture':
      return browser.tabs.create({ url: browser.runtime.getURL(`/editor.html#${msg.id}`) });
    case 'trash':
      return trashCapture(msg.id);
    case 'index':
      return indexCaptures();
    case 'download': {
      const c = await getCapture(msg.id);
      return saveImage(msg.dataUrl, c ? fileName(c) : 'Prism capture.png');
    }
    case 'menu-capture': {
      // The menu has closed; capture the tab it was opened over.
      const [active] = await browser.tabs.query({ active: true, currentWindow: true });
      if (active?.id) void openOverlay(active, Date.now(), msg.mode === 'area' ? undefined : msg.mode);
      return;
    }
    case 'open-library':
      return openLibrary();
    case 'ocr-now': {
      await ensureOffscreen();
      const r = (await browser.runtime.sendMessage({ to: 'offscreen', type: 'ocr-now', id: msg.id } satisfies ToOffscreen)) as { lines: OcrLines };
      // Never hand out text that sits under a blur.
      const lines = hideBlurred(r?.lines ?? [], (await getCapture(msg.id))?.edit?.layers);
      return { text: allText(lines), lines };
    }
  }
}

// Frame probes answer "what element is at (x, y)?" inside iframes (SPEC §19 R4).
// allFrames reaches cross-origin frames only with host permission for their origin.
async function probeFrames(tabId: number) {
  try {
    const res = await browser.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['/frame-probe.js'] });
    return { frames: res.length };
  } catch {
    return { frames: 0 };
  }
}

function scrollPositions(m: PageMetrics): number[] {
  const ys: number[] = [];
  for (let y = 0; y < m.scrollHeight; y += m.viewportHeight) ys.push(Math.min(y, m.scrollHeight - m.viewportHeight));
  return [...new Set(ys.map((y) => Math.max(0, y)))];
}

// Method B by default (tab capture, fast); method A when tab capture is unavailable (SPEC §19 R1).
// The same engine captures a whole page or one scrolling box (SPEC §6 "Scrollable element").
async function fullPage(tab: Browser.tabs.Tab, meta: CaptureMeta, target: ScrollTarget): Promise<Saved> {
  const t0 = performance.now();
  let result: { blob: Blob; scale: number; m: PageMetrics };
  try {
    result = await fullPageB(tab, target);
  } catch (e) {
    await log({ spike: 'full-page-B', ok: false, detail: `Falling back to A: ${String(e)}`, url: tab.url });
    result = await fullPageA(tab, target);
  }
  const { blob, scale, m } = result;
  const sensitive = toImage(m.found, { x: 0, y: 0, width: m.clip.width, height: m.scrollHeight }, scale);
  const { capture, rendered, hidden } = await store(blob, { ...meta, scale }, sensitive);
  return { id: capture.id, dataUrl: await blobToDataUrl(rendered), ms: Math.round(performance.now() - t0), hidden };
}

async function fullPageA(tab: Browser.tabs.Tab, target: ScrollTarget): Promise<{ blob: Blob; scale: number; m: PageMetrics }> {
  const t0 = performance.now();
  const m = await sendToTab<PageMetrics>(tab.id!, { type: 'fp-prepare', target });
  const ys = scrollPositions(m);
  const stitcher = new Stitcher(m.clip, m.scrollHeight, m.viewportWidth);
  try {
    for (const [index, y] of ys.entries()) {
      const actualY = await sendToTab<number>(tab.id!, { type: 'fp-scroll', y, index });
      const bmp = await createImageBitmap(await dataUrlToBlob(await captureVisible(tab.windowId!)));
      stitcher.add(bmp, bmp.width, bmp.height, actualY);
      bmp.close();
    }
  } finally {
    await sendToTab(tab.id!, { type: 'fp-restore' });
  }
  const blob = await stitcher.finish();
  const ms = Math.round(performance.now() - t0);
  await log({
    spike: 'full-page-A',
    ok: true,
    ms,
    detail: `${target} · ${ys.length} screens · ${Math.round(ms / ys.length)} ms/screen · ${Math.round(m.clip.width)}×${m.scrollHeight} @${stitcher.scale}x${stitcher.clipped ? ' · CLIPPED at canvas limit' : ''}`,
    url: tab.url,
  });
  return { blob, scale: stitcher.scale, m };
}

async function fullPageB(tab: Browser.tabs.Tab, target: ScrollTarget): Promise<{ blob: Blob; scale: number; m: PageMetrics }> {
  const t0 = performance.now();
  const streamId = await browser.tabCapture.getMediaStreamId({ targetTabId: tab.id! });
  await ensureOffscreen();
  const m = await sendToTab<PageMetrics>(tab.id!, { type: 'fp-prepare', target });
  const ys = scrollPositions(m);
  const sendOff = <T>(msg: ToOffscreen) => browser.runtime.sendMessage(msg) as Promise<T>;
  let detail: string;
  let scale = m.dpr;
  let finished = false;
  try {
    const started = await sendOff<{ videoWidth: number; videoHeight: number; error?: string }>({
      to: 'offscreen',
      type: 'b-start',
      streamId,
      viewportWidth: m.viewportWidth,
      // The stream shows the whole tab; sizing it from a scrolling box's height would squash every frame.
      viewportHeight: m.tabHeight,
      dpr: m.dpr,
      totalHeight: m.scrollHeight,
      clip: m.clip,
    });
    if (started.error) throw new Error(started.error);
    // A stream that isn't shaped like the tab would distort every frame: use the fallback instead.
    const want = m.viewportWidth / m.tabHeight;
    const got = started.videoWidth / started.videoHeight;
    if (Math.abs(got / want - 1) > 0.02) throw new Error(`stream ${started.videoWidth}×${started.videoHeight} doesn't match the tab's shape (${m.viewportWidth}×${m.tabHeight})`);
    let prevY = m.scrollY;
    for (const [index, y] of ys.entries()) {
      const scrolledAt = Date.now();
      const actualY = await sendToTab<number>(tab.id!, { type: 'fp-scroll', y, index });
      // No movement means no new frame will come; the current one is already right.
      await sendOff({ to: 'offscreen', type: 'b-grab', y: actualY, scrolledAt: actualY === prevY ? 0 : scrolledAt });
      prevY = actualY;
    }
    const fin = await sendOff<{ timeouts: number; waited: number; clipped: boolean; scale: number; error?: string }>({ to: 'offscreen', type: 'b-finish' });
    finished = true;
    if (fin.error) throw new Error(fin.error);
    scale = fin.scale;
    detail = `${target} · ${ys.length} screens · stream ${started.videoWidth}×${started.videoHeight} · ${fin.timeouts} frame timeouts · ${fin.waited} ms waiting for frames${fin.clipped ? ' · CLIPPED' : ''}`;
  } finally {
    if (!finished) await sendOff({ to: 'offscreen', type: 'b-stop' }).catch(() => {});
    await sendToTab(tab.id!, { type: 'fp-restore' });
  }
  const ms = Math.round(performance.now() - t0);
  await log({ spike: 'full-page-B', ok: true, ms, detail: `${detail} · ${Math.round(ms / ys.length)} ms/screen`, url: tab.url });
  return { blob: (await getBlob('latest'))!, scale, m };
}

async function ensureOffscreen() {
  const url = browser.runtime.getURL('/offscreen.html');
  const existing = await browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (existing.length) return;
  await browser.offscreen.createDocument({
    url,
    reasons: ['USER_MEDIA', 'WORKERS'],
    justification: 'Read tab frames for full-page capture; run OCR so captures are searchable',
  });
}
