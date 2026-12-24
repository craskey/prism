import type { PageMetrics, Saved, ScrollTarget, SpikeEntry, ToBackground, ToOffscreen, ToOverlay } from '@/lib/messages';
import { addLog, getBlob, listLog } from '@/lib/store';
import { blobToDataUrl, dataUrlToBlob, Stitcher } from '@/lib/image';
import { displayTitle, fileName, getCapture, latestCapture, listCaptures, purgeTrash, saveCapture, setCaptureFlow, setDevSnapshot, trashCapture, type CaptureMeta } from '@/lib/captures';
import { buildSnapshot, fromConsoleApi, fromException, fromLog, type ConsoleEntry, type HarEntry } from '@/lib/devsnap';
import { saveImage } from '@/lib/download';
import { getPrefs } from '@/lib/prefs';
import { applyAutoRedact } from '@/lib/redact-apply';
import { toImage, type Sensitive } from '@/lib/redact';
import { allText, hideBlurred, type OcrLines } from '@/lib/livetext';
import { getFlow, putFlow, updateFlow, type Flow, type FlowAction } from '@/lib/flows';
import { FAILURE_KEY, failureText, type Failure } from '@/lib/blocked';

// captureVisibleTab is limited to 2 calls/second (MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND).
const CAPTURE_INTERVAL_MS = 510;

let lastCaptureAt = 0;

export default defineBackground(() => {
  browser.commands.onCommand.addListener((command, tab) => {
    if (!tab?.id) return;
    if (command === 'open-overlay' || command === 'repeat-capture') void captureOrStep(tab, command);
    if (command === 'toggle-flow') void toggleFlow(tab);
    if (command === 'toggle-record') void toggleRecording(tab);
  });
  // A flow belongs to its tab; closing the tab ends it.
  browser.tabs.onRemoved.addListener(async (tabId) => {
    if ((await flowSession())?.tabId === tabId) await stopFlow();
  });
  // A recording outlives a sleeping worker; put its badge back if the worker restarted mid-recording.
  void recSession().then((s) => s && badge(s));
  // Prism's DevTools page connects while DevTools is open on a tab (SPEC §9).
  browser.runtime.onConnect.addListener((port) => {
    const m = port.name.match(/^prism-devtools:(\d+)$/);
    if (!m) return;
    const tabId = Number(m[1]);
    devPorts.set(tabId, port);
    port.onDisconnect.addListener(() => devPorts.get(tabId) === port && devPorts.delete(tabId));
  });

  // The Library has no default shortcut (Chrome allows 4; SPEC §15.2), so it lives on the icon's menu.
  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({ id: 'open-library', title: 'Open Library', contexts: ['action'] });
  });
  browser.contextMenus.onClicked.addListener((info, tab) => info.menuItemId === 'open-library' && openLibrary(tab));
  browser.commands.onCommand.addListener((command, tab) => command === 'open-library' && openLibrary(tab));

  // Trash empties itself after 30 days.
  void purgeTrash();

  // Automated test build only: lets the harness do what the shortcut would (no human to press it).
  if (import.meta.env.MODE === 'test') {
    Object.assign(globalThis, { __prismTest: { openOverlay, repeatLastArea, captureFailed, listLog, latestCapture, store, startFlow, stopFlow, takeStep, undoStep, startRecording, stopRecording, pauseRecording, fakeDevtools: (tabId: number, entries: HarEntry[] | null) => (entries ? fakeDevtools.set(tabId, entries) : fakeDevtools.delete(tabId)) } });
  }

  browser.runtime.onMessage.addListener((msg: ToBackground, sender, sendResponse) => {
    if (msg.to !== 'bg') return;
    handle(msg, sender).then(sendResponse, (e) => sendResponse({ error: String(e?.message ?? e) }));
    return true;
  });
});

const log = (entry: Omit<SpikeEntry, 'id' | 'at'>) => addLog(entry);

// ── navigation: one tab per Prism page ────────────────────────────────────────
// A page that's already open is switched to, never duplicated. The Library is one tab: from another
// Prism page it opens in that same tab. Captures, flows and videos open next to where you are.

const EXT = browser.runtime.getURL('/');
// The toolbar menu closes itself after a click, so it's never a place to open a page "in".
const isPrismPage = (t?: Browser.tabs.Tab) => !!t?.url?.startsWith(EXT) && !t.url.includes('/popup.html');

async function openPage(path: string, from?: Browser.tabs.Tab, opts: { here?: boolean; leave?: boolean; samePage?: boolean } = {}) {
  const url = browser.runtime.getURL(path as '/library.html');
  const page = url.split(/[?#]/)[0]!;
  const open = await browser.tabs.query({ url: `${EXT}*` });
  // samePage: any tab of this page will do (the Library; the permission page, whatever it asked for).
  const existing = open.find((t) => (opts.samePage ? t.url?.split(/[?#]/)[0] === page : t.url === url));
  if (existing?.id) {
    if (existing.url !== url) await browser.tabs.update(existing.id, { url });
    await browser.tabs.update(existing.id, { active: true });
    await browser.windows.update(existing.windowId, { focused: true }).catch(() => {});
    if (opts.leave && from?.id && from.id !== existing.id) await browser.tabs.remove(from.id);
    return;
  }
  if ((opts.here || opts.leave) && from?.id && isPrismPage(from)) return void (await browser.tabs.update(from.id, { url }));
  // openerTabId: so Done on that page returns here.
  await browser.tabs.create({ url, ...(from?.id && from.index !== undefined && { index: from.index + 1, windowId: from.windowId, openerTabId: from.id }) });
}

const openLibrary = (from?: Browser.tabs.Tab, leave = false) => openPage('/library.html', from, { here: true, leave, samePage: true });


// Every capture is saved (secrets hidden as removable **** layers, original untouched), then read by
// OCR in the background so it becomes searchable. Returns what to copy.
async function store(blob: Blob, meta: CaptureMeta, sensitive: Sensitive[] = [], tabId?: number) {
  const { rendered, edit, hidden } = await applyAutoRedact(blob, sensitive);
  const capture = await saveCapture(blob, meta, { edit, sensitive, rendered });
  void indexCaptures([capture.id]);
  // DevTools open on that tab: keep its console + network as they were at the capture moment.
  if (tabId !== undefined) void keepDevSnapshot(capture.id, tabId, meta.url);
  const flowStep = await addFlowStep(capture.id, meta);
  return { capture, rendered, hidden, flowStep };
}

// ── console + network snapshot (SPEC §9) ─────────────────────────────────────
// Only for tabs with DevTools open. Network: exactly DevTools' Network panel, from Prism's DevTools
// page. Console: exactly what Chrome holds, read by attaching the debugger for a moment *after* the
// capture (so Chrome's "debugging" bar is never in the picture), then cut at the capture moment.

const devPorts = new Map<number, Browser.runtime.Port>();
const moments = new Map<number, number>(); // tab → when its last snapshot image was taken
const markMoment = (tabId?: number) => tabId !== undefined && moments.set(tabId, Date.now());
let harSeq = 0;
// Test build only: stands in for the DevTools page, which automated tests can't open.
const fakeDevtools = new Map<number, HarEntry[]>();

function askHar(tabId: number): Promise<HarEntry[] | null> {
  if (fakeDevtools.has(tabId)) return Promise.resolve(fakeDevtools.get(tabId)!);
  const port = devPorts.get(tabId);
  if (!port) return Promise.resolve(null);
  const id = ++harSeq;
  return new Promise((resolve) => {
    const done = (entries: HarEntry[] | null) => {
      port.onMessage.removeListener(onMsg);
      resolve(entries);
    };
    const onMsg = (m: { type: string; id: number; entries: HarEntry[] }) => m.type === 'har' && m.id === id && done(m.entries);
    port.onMessage.addListener(onMsg);
    port.postMessage({ type: 'har', id });
    setTimeout(() => done(null), 3000);
  });
}

// Chrome replays the console it has kept for the page when a debugger enables Runtime and Log.
async function readConsole(tabId: number): Promise<ConsoleEntry[]> {
  const target = { tabId };
  const out: ConsoleEntry[] = [];
  type ApiCall = Parameters<typeof fromConsoleApi>[0];
  const calls: { i: number; p: ApiCall }[] = [];
  const onEvent = (src: { tabId?: number }, method: string, params?: object) => {
    if (src.tabId !== tabId || !params) return;
    if (method === 'Runtime.consoleAPICalled') calls.push({ i: out.push(fromConsoleApi(params as ApiCall)) - 1, p: params as ApiCall });
    else if (method === 'Runtime.exceptionThrown') out.push(fromException(params as Parameters<typeof fromException>[0]));
    else if (method === 'Log.entryAdded') out.push(fromLog(params as Parameters<typeof fromLog>[0]));
  };
  browser.debugger.onEvent.addListener(onEvent);
  try {
    await browser.debugger.attach(target, '1.3');
    await browser.debugger.sendCommand(target, 'Runtime.enable');
    await browser.debugger.sendCommand(target, 'Log.enable');
    await new Promise((r) => setTimeout(r, 150)); // the replay arrives as events
    // Replayed messages carry objects without their contents ("Object"); Chrome still holds the
    // objects, so read their own properties while attached and print them as DevTools would.
    for (const { i, p } of calls.slice(-200)) {
      if (!p.args.some((a) => a.type === 'object' && a.objectId && !a.preview)) continue;
      for (const a of p.args) if (a.type === 'object' && a.objectId && !a.preview && a.subtype !== 'null') a.preview = await previewOf(target, a.objectId, a.subtype);
      out[i] = fromConsoleApi(p);
    }
  } finally {
    browser.debugger.onEvent.removeListener(onEvent);
    await browser.debugger.detach(target).catch(() => {});
  }
  return out;
}

// One level of an object's own properties, like DevTools' one-line preview: {id: 7, name: 'Jo'}.
async function previewOf(target: { tabId: number }, objectId: string, subtype?: string) {
  type Prop = { name: string; enumerable?: boolean; value?: { type: string; subtype?: string; value?: unknown; description?: string } };
  try {
    const r = (await browser.debugger.sendCommand(target, 'Runtime.getProperties', { objectId, ownProperties: true })) as { result: Prop[] };
    const props = r.result.filter((p) => p.enumerable && p.value && !(subtype === 'array' && p.name === 'length'));
    const shown = props.slice(0, 8).map((p) => ({
      name: p.name,
      type: p.value!.type,
      value: p.value!.type === 'object' ? (p.value!.subtype === 'null' ? 'null' : (p.value!.description ?? 'Object')) : String(p.value!.value ?? p.value!.description),
    }));
    return { properties: shown, overflow: props.length > 8 };
  } catch {
    return undefined;
  }
}

async function keepDevSnapshot(captureId: string, tabId: number, pageUrl: string) {
  const at = moments.get(tabId) ?? Date.now();
  try {
    const har = await askHar(tabId);
    if (!har) return; // DevTools isn't open on this tab: a plain screenshot
    const consoleEntries = await readConsole(tabId).catch(async (e) => {
      await log({ spike: 'record', ok: false, detail: `Console not read: ${String(e)}`, url: pageUrl });
      return [] as ConsoleEntry[];
    });
    const snap = buildSnapshot(at, pageUrl, consoleEntries, har);
    await setDevSnapshot(captureId, snap);
    await log({ spike: 'devtools', ok: true, detail: `${snap.console.length} console · ${snap.network.length} requests · ${snap.counts.errors} errors · ${snap.counts.failed} failed`, url: pageUrl });
    await browser.tabs.sendMessage(tabId, { type: 'dev-saved', id: captureId, counts: snap.counts }, { frameId: 0 }).catch(() => {});
  } catch (e) {
    await log({ spike: 'devtools', ok: false, detail: `Snapshot failed: ${String(e)}`, url: pageUrl });
  }
}

// ── flows (SPEC §7) ──────────────────────────────────────────────────────────
// While a flow records, a content script on every page logs what you do (only in the flow's tab);
// each capture becomes the next step, carrying the actions since the step before.

type FlowSession = { flowId: string; tabId: number; pending: FlowAction[] };
const SESSION_KEY = 'flowSession';
const SCRIPT_ID = 'prism-flow';
const ALL_SITES = { origins: ['<all_urls>'] };

const flowSession = async () => ((await browser.storage.session.get(SESSION_KEY))[SESSION_KEY] as FlowSession | undefined) ?? null;
const setFlowSession = (s: FlowSession | null) => (s ? browser.storage.session.set({ [SESSION_KEY]: s }) : browser.storage.session.remove(SESSION_KEY));

// Session changes run one at a time: events arrive in bursts (two fields typed, then a click), and
// concurrent read-modify-write would drop some of them.
let sessionQueue: Promise<unknown> = Promise.resolve();
function changeSession<T>(fn: (s: FlowSession | null) => Promise<T>): Promise<T> {
  const next = sessionQueue.then(async () => fn(await flowSession()));
  sessionQueue = next.catch(() => {});
  return next;
}

async function flowState() {
  const s = await flowSession();
  const f = s && (await getFlow(s.flowId));
  if (!f) return { active: false as const };
  // The capture shortcut as you've set it, so the pill's + Step shows the right key.
  const key = (await browser.commands.getAll()).find((c) => c.name === 'open-overlay')?.shortcut ?? '';
  return { active: true as const, name: f.name, steps: f.steps.length, flowId: f.id, key };
}

// `added` lets the pill show the step it just took (its thumbnail), in place of a capture thumbnail.
async function broadcastFlow(added?: { n: number; thumb: string }) {
  const s = await flowSession();
  if (s) await browser.tabs.sendMessage(s.tabId, { type: 'flow-state', ...(await flowState()), added }, { frameId: 0 }).catch(() => {});
}

// While a flow records in this tab, the capture shortcut takes a step: one press, the visible page.
async function captureOrStep(tab: Browser.tabs.Tab, command: string) {
  if ((await flowSession())?.tabId === tab.id) return takeStep(tab);
  if (command === 'open-overlay') return openOverlay(tab, Date.now());
  return repeatLastArea(tab);
}

async function takeStep(tab: Browser.tabs.Tab) {
  try {
    await browser.scripting.executeScript({ target: { tabId: tab.id! }, files: ['/overlay.js'] });
    await prepareTab(tab.id!);
    const snapshot = await captureVisible(tab.windowId!);
    markMoment(tab.id); // the picture is this moment; so is the console + network snapshot
    await sendToTab(tab.id!, { type: 'step', snapshot });
  } catch (e) {
    await log({ spike: 'clipboard', ok: false, detail: `Flow step failed: ${String(e)}`, url: tab.url });
    await captureFailed(tab, e);
  }
}

// Undo the last step: it leaves the flow and its capture goes to Trash.
const undoStep = () =>
  changeSession(async (s) => {
    if (!s) return;
    let id: string | undefined;
    await updateFlow(s.flowId, (f) => ((id = f.steps.at(-1)?.captureId), { ...f, steps: f.steps.slice(0, -1) }));
    if (id) await trashCapture(id);
    await broadcastFlow();
  });

async function startFlow(tab: Browser.tabs.Tab): Promise<{ ok: boolean; needsPermission?: boolean }> {
  return changeSession(async (cur) => (cur ? { ok: true } : beginFlow(tab)));
}

async function beginFlow(tab: Browser.tabs.Tab): Promise<{ ok: boolean; needsPermission?: boolean }> {
  if (!(await browser.permissions.contains(ALL_SITES))) return { ok: false, needsPermission: true };
  const flow: Flow = { id: crypto.randomUUID(), name: '', createdAt: Date.now(), startUrl: tab.url ?? '', steps: [] };
  await putFlow(flow);
  await setFlowSession({ flowId: flow.id, tabId: tab.id!, pending: [] });
  await browser.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] }).catch(() => {});
  await browser.scripting.registerContentScripts([{ id: SCRIPT_ID, js: ['flow.js'], matches: ['<all_urls>'], runAt: 'document_idle', persistAcrossSessions: false }]);
  await browser.scripting.executeScript({ target: { tabId: tab.id! }, files: ['/flow.js'] }).catch(() => {});
  return { ok: true };
}

async function stopFlow() {
  const s = await changeSession(async (cur) => {
    if (cur) await setFlowSession(null);
    return cur;
  });
  if (!s) return;
  await browser.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] }).catch(() => {});
  await browser.tabs.sendMessage(s.tabId, { type: 'flow-ended' }, { frameId: 0 }).catch(() => {});
  const f = await getFlow(s.flowId);
  if (f && !f.steps.length) await putFlow({ ...f, deletedAt: Date.now() }); // nothing captured: nothing to keep
  else if (f) await openFlow(f.id, await browser.tabs.get(s.tabId).catch(() => undefined)); // see what you recorded, next to where you were
}

const openFlow = (id: string, from?: Browser.tabs.Tab) => openPage(`/flow-view.html#${id}`, from);

async function toggleFlow(tab: Browser.tabs.Tab) {
  if (await flowSession()) return stopFlow();
  const r = await startFlow(tab);
  // The shortcut can't ask for permission itself; the toolbar menu can, so open it.
  if (r.needsPermission) await browser.action.openPopup().catch(() => {});
}

// Inside the session queue, so an undo or another step can't interleave with this one.
const addFlowStep = (captureId: string, meta: CaptureMeta) => changeSession((s) => (s ? appendStep(s, captureId, meta) : Promise.resolve(undefined)));

async function appendStep(s: FlowSession, captureId: string, meta: CaptureMeta): Promise<number> {
  await setFlowSession({ ...s, pending: [] });
  let n = 0;
  const capture = await getCapture(captureId);
  await updateFlow(s.flowId, (f) => {
    const steps = [...f.steps, { captureId, actions: s.pending, url: meta.url, at: Date.now(), ...(meta.alert && { hint: meta.alert }) }];
    n = steps.length;
    return { ...f, steps, name: f.name || (capture ? displayTitle(capture) : 'Flow') };
  });
  if (capture) await setCaptureFlow(captureId, s.flowId);
  await broadcastFlow(capture?.thumb ? { n, thumb: await blobToDataUrl(capture.thumb) } : undefined);
  return n;
}

// ── recording (SPEC §8.1) ────────────────────────────────────────────────────
// The offscreen document records; the toolbar icon is the control surface (badge timer, menu with
// Pause / Stop / Discard), because anything Prism drew on the page would end up in the video.

type RecSession = { tabId: number; elapsed: number; paused: boolean; startedAt: number };
const REC_KEY = 'recSession';
const REC_WARN_S = 270; // 4:30: the badge turns amber
const recSession = async () => ((await browser.storage.session.get(REC_KEY))[REC_KEY] as RecSession | undefined) ?? null;
const setRecSession = (s: RecSession | null) => (s ? browser.storage.session.set({ [REC_KEY]: s }) : browser.storage.session.remove(REC_KEY));
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

async function badge(s: RecSession | null) {
  if (!s) return browser.action.setBadgeText({ text: '' });
  await browser.action.setBadgeBackgroundColor({ color: s.paused ? '#8B8B97' : s.elapsed >= REC_WARN_S ? '#F5A524' : '#E5484D' });
  await browser.action.setBadgeTextColor?.({ color: '#FFFFFF' });
  await browser.action.setBadgeText({ text: s.paused ? '❚❚' : clock(s.elapsed) });
}

async function toggleRecording(tab: Browser.tabs.Tab) {
  if (await recSession()) return stopRecording(true);
  return startRecording(tab);
}

async function startRecording(tab: Browser.tabs.Tab): Promise<{ ok: boolean; error?: string }> {
  if (await recSession()) return { ok: true };
  if (starting) return { ok: false, error: 'Already starting' };
  starting = true;
  try {
    // Chrome hands out tab streams only after a click or shortcut on Prism. Automated tests can't
    // give one, so the test build records a synthetic stream instead (everything after the source is real).
    const streamId = await browser.tabCapture.getMediaStreamId({ targetTabId: tab.id! }).catch((e) => {
      if (import.meta.env.MODE === 'test') return 'test';
      throw e;
    });
    await ensureOffscreen();
    const { recCamera, recMic } = await getPrefs();

    // Camera / mic first, on this page: Chrome asks right here if Prism isn't allowed yet. Only when
    // they're live: the countdown, then recording. Refused or unavailable: nothing records.
    if (recCamera || recMic) {
      const b = await showBubble(tab.id!, { cam: recCamera, mic: recMic });
      if (!b.ok) {
        await hideBubble(tab.id!);
        const off = recCamera && recMic ? 'Camera and Mic' : recCamera ? 'Camera' : 'Mic';
        await notice(tab.id!, `Recording didn’t start: ${b.error}. Turn ${off} off in the Prism menu to record without ${recCamera && recMic ? 'them' : 'it'}.`);
        return { ok: false, error: b.error };
      }
    }
    await countdown(tab.id!);
    // The tab's size, and its main heading as the default name (as screenshots get theirs).
    const [size] = await browser.scripting.executeScript({
      target: { tabId: tab.id! },
      func: () => [innerWidth * devicePixelRatio, innerHeight * devicePixelRatio, (document.querySelector('h1')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), innerWidth, innerHeight, devicePixelRatio] as const,
    });
    const [w, h, heading, vw, vh, dpr] = size!.result as [number, number, string, number, number, number];
    const uad = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
    const r = (await browser.runtime.sendMessage({
      to: 'offscreen',
      type: 'rec-start',
      streamId,
      width: w,
      height: h,
      mic: recMic,
      meta: { url: tab.url ?? '', pageTitle: tab.title ?? '', ...(heading && { heading }), env: { browser: navigator.userAgent.match(/(Edg|Chrome)\/[\d.]+/)?.[0]?.replace('Edg', 'Edge') ?? '', os: uad?.platform ?? '', viewport: [vw, vh], dpr } },
    } satisfies ToOffscreen)) as { error?: string };
    if (r?.error) {
      await hideBubble(tab.id!);
      throw new Error(r.error);
    }
    const s = { tabId: tab.id!, elapsed: 0, paused: false, startedAt: Date.now() };
    await setRecSession(s);
    await badge(s);
    await log({ spike: 'record', ok: true, detail: `recording started · ${(r as { mime?: string }).mime ?? ''}${(r as { mic?: boolean }).mic ? ' · mic' : ''}${recCamera ? ' · camera' : ''}`, url: tab.url });
    return { ok: true };
  } catch (e) {
    await log({ spike: 'record', ok: false, detail: `Recording failed: ${String(e)}`, url: tab.url });
    return { ok: false, error: String(e) };
  } finally {
    starting = false;
  }
}

// 3-2-1 on the page, gone before the first frame is recorded. Enter or Esc skip it.
async function countdown(tabId: number) {
  await browser.scripting
    .executeScript({
      target: { tabId },
      func: () =>
        new Promise<void>((done) => {
          const host = document.createElement('prism-countdown');
          const root = host.attachShadow({ mode: 'closed' });
          root.innerHTML = `<style>:host{all:initial}div{position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:rgba(14,14,18,.35);font:700 96px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;color:#fff;text-shadow:0 4px 24px rgba(0,0,0,.4)}</style><div>3</div>`;
          document.documentElement.append(host);
          const el = root.querySelector('div')!;
          let n = 3;
          const finish = () => {
            clearInterval(t);
            removeEventListener('keydown', key, true);
            host.remove();
            // Two frames so the countdown is off screen before recording starts.
            requestAnimationFrame(() => requestAnimationFrame(() => done()));
          };
          const key = (e: KeyboardEvent) => (e.key === 'Enter' || e.key === 'Escape') && (e.preventDefault(), finish());
          addEventListener('keydown', key, true);
          const t = setInterval(() => (--n ? (el.textContent = String(n)) : finish()), 1000);
        }),
    })
    .catch(() => {}); // pages Prism can't script still record, just without a countdown
}

// The camera bubble follows page loads when Prism may run on every site (granted for flows);
// otherwise it stays on the page where recording started. Resolves once the picture is live.
const BUBBLE_ID = 'prism-bubble';
const BUBBLE_WAIT_MS = 90_000;
const bubbleWaiters = new Map<number, (r: { ok: boolean; error?: string }) => void>();
let starting = false;

async function showBubble(tabId: number, wants: { cam: boolean; mic: boolean }): Promise<{ ok: boolean; error?: string }> {
  const ready = new Promise<{ ok: boolean; error?: string }>((resolve) => {
    bubbleWaiters.set(tabId, resolve);
    // Long enough to read Chrome's prompt and answer it.
    setTimeout(() => resolve({ ok: false, error: 'no answer to the permission prompt' }), BUBBLE_WAIT_MS);
  });
  try {
    await browser.scripting.executeScript({ target: { tabId }, args: [wants], func: (w: { cam: boolean; mic: boolean }) => void (window.__prismBubbleWants = w) });
    await browser.scripting.executeScript({ target: { tabId }, files: ['/camera-bubble.js'] });
  } catch {
    return { ok: false, error: 'Prism can’t run on this page' };
  }
  const r = await ready;
  bubbleWaiters.delete(tabId);
  // The camera picture follows page loads (the mic is already allowed by then).
  if (r.ok && wants.cam && (await browser.permissions.contains(ALL_SITES))) {
    await browser.scripting.unregisterContentScripts({ ids: [BUBBLE_ID] }).catch(() => {});
    await browser.scripting.registerContentScripts([{ id: BUBBLE_ID, js: ['camera-bubble.js'], matches: ['<all_urls>'], runAt: 'document_idle', persistAcrossSessions: false }]);
  }
  return r;
}

// A short message on the page, for when a recording or a capture can't happen. False when Chrome
// won't let Prism draw on this page (its own pages, the Web Store), so the caller can say it elsewhere.
async function notice(tabId: number, text: string): Promise<boolean> {
  return browser.scripting
    .executeScript({
      target: { tabId },
      args: [text],
      func: (t: string) => {
        const host = document.createElement('prism-notice');
        const root = host.attachShadow({ mode: 'closed' });
        root.innerHTML = `<style>:host{all:initial}div{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;max-width:520px;padding:10px 16px;border-radius:10px;background:#17171D;border:1px solid #26262E;color:#ECECF1;font:500 13px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35)}</style><div role="status"></div>`;
        root.querySelector('div')!.textContent = t;
        document.documentElement.append(host);
        setTimeout(() => host.remove(), 6000);
      },
    })
    .then(() => true, () => false);
}

// A capture that didn't happen always says why (SPEC §20, 0.5.2). On the page when Prism can draw
// there; otherwise on the toolbar icon and in the menu, which opens to show it.
async function captureFailed(tab: Browser.tabs.Tab, error: unknown) {
  const text = failureText(tab.url, error);
  if (tab.id && (await notice(tab.id, text))) return;
  const at = Date.now();
  await browser.storage.session.set({ [FAILURE_KEY]: { text, tabId: tab.id, at } satisfies Failure });
  if (tab.id && !(await recSession())) {
    const tabId = tab.id;
    await browser.action.setBadgeBackgroundColor({ tabId, color: '#E5484D' });
    await browser.action.setBadgeText({ tabId, text: '!' });
    await browser.action.setTitle({ tabId, title: `Prism: ${text}` });
    setTimeout(() => void clearFailure(tabId, at), 10_000);
  }
  await browser.action.openPopup().catch(() => {}); // the menu shows the reason
}

// Only the failure that was shown (`at`) is cleared, not a newer one.
async function clearFailure(tabId: number | undefined, at: number) {
  const now = (await browser.storage.session.get(FAILURE_KEY))[FAILURE_KEY] as Failure | undefined;
  if (now?.at === at) await browser.storage.session.remove(FAILURE_KEY);
  if (tabId === undefined) return;
  await browser.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  await browser.action.setTitle({ tabId, title: '' }).catch(() => {}); // back to the default title
}
async function hideBubble(tabId: number) {
  await browser.scripting.unregisterContentScripts({ ids: [BUBBLE_ID] }).catch(() => {});
  await browser.tabs.sendMessage(tabId, { type: 'bubble-off' }, { frameId: 0 }).catch(() => {});
}

async function pauseRecording(on: boolean) {
  const s = await recSession();
  if (!s) return;
  await browser.runtime.sendMessage({ to: 'offscreen', type: 'rec-pause', on } satisfies ToOffscreen);
  const next = { ...s, paused: on };
  await setRecSession(next);
  await badge(next);
}

let stopping: Promise<string | null> | null = null;
function stopRecording(keep: boolean) {
  return (stopping ??= (async () => {
    try {
      if (!(await recSession())) return null;
      const s = (await recSession())!;
      const r = (await browser.runtime.sendMessage({ to: 'offscreen', type: 'rec-stop', keep } satisfies ToOffscreen)) as { id: string | null };
      await hideBubble(s.tabId);
      await setRecSession(null);
      await badge(null);
      if (r?.id) await openPage(`/video.html#${r.id}`, await browser.tabs.get(s.tabId).catch(() => undefined));
      return r?.id ?? null;
    } finally {
      stopping = null;
    }
  })());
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
    markMoment(tab.id); // the picture is this moment; so is the console + network snapshot
    await sendToTab(tab.id!, { type: 'open', snapshot, t0, then });
  } catch (e) {
    await log({ spike: 'latency', ok: false, detail: `Could not open on this page: ${String(e)}`, url: tab.url });
    await captureFailed(tab, e);
  }
}

async function repeatLastArea(tab: Browser.tabs.Tab) {
  try {
    await browser.scripting.executeScript({ target: { tabId: tab.id! }, files: ['/overlay.js'] });
    await prepareTab(tab.id!);
    const snapshot = await captureVisible(tab.windowId!);
    markMoment(tab.id); // the picture is this moment; so is the console + network snapshot
    await sendToTab(tab.id!, { type: 'repeat', snapshot });
  } catch (e) {
    await log({ spike: 'area', ok: false, detail: `Repeat failed: ${String(e)}`, url: tab.url });
    await captureFailed(tab, e);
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
      const { capture, rendered, hidden, flowStep } = await store(await dataUrlToBlob(msg.dataUrl), msg.meta, msg.sensitive, sender.tab?.id);
      return { id: capture.id, dataUrl: hidden ? await blobToDataUrl(rendered) : msg.dataUrl, ms: 0, hidden, flowStep } satisfies Saved;
    }
    case 'capture-visible':
      markMoment(sender.tab?.id); // delayed capture: the moment is now
      return captureVisible(tab.windowId!);
    case 'full-page':
      return fullPage(tab, msg.meta, msg.target);
    case 'probe-frames':
      return probeFrames(tab.id!);
    case 'log':
      return log(msg.entry);
    case 'capture-failed':
      return captureFailed(tab, msg.error);
    case 'failure-seen':
      return clearFailure(msg.tabId, msg.at);
    case 'open-capture': {
      // A recording opens in the video page, everything else in the editor.
      const page = (await getCapture(msg.id))?.kind === 'video' ? 'video' : 'editor';
      return openPage(`/${page}.html#${msg.id}`, sender.tab);
    }
    case 'trash':
      return trashCapture(msg.id);
    case 'index':
      return indexCaptures();
    case 'flow-hello': {
      const s = await flowSession();
      return s && sender.tab?.id === s.tabId ? flowState() : { active: false };
    }
    case 'flow-event':
      return changeSession(async (s) => {
        if (s && sender.tab?.id === s.tabId) await setFlowSession({ ...s, pending: [...s.pending, msg.action].slice(-500) });
      });
    case 'flow-start': {
      const [active] = await browser.tabs.query({ active: true, currentWindow: true });
      return active ? startFlow(active) : { ok: false };
    }
    case 'flow-stop':
      return stopFlow();
    case 'rec-start': {
      const [active] = await browser.tabs.query({ active: true, currentWindow: true });
      return active ? startRecording(active) : { ok: false };
    }
    case 'bubble-ready':
      if (sender.tab?.id) bubbleWaiters.get(sender.tab.id)?.({ ok: msg.ok, error: msg.error });
      return;
    case 'bubble-lost': {
      // The camera died mid-recording: pause rather than record a dead camera, and say why.
      const s = await recSession();
      if (!s || sender.tab?.id !== s.tabId) return;
      await hideBubble(s.tabId);
      if (!s.paused) await pauseRecording(true);
      await notice(s.tabId, `Recording paused: ${msg.error}. Resume from the Prism menu to go on without the camera, or stop.`);
      return;
    }
    case 'rec-pause':
      return pauseRecording(msg.on);
    case 'rec-stop':
      return stopRecording(msg.keep);
    case 'rec-status':
      return recSession();
    case 'rec-tick': {
      const s = await recSession();
      if (!s) return;
      const next = { ...s, elapsed: msg.elapsed };
      await setRecSession(next);
      return badge(next);
    }
    case 'rec-limit':
    case 'rec-ended':
      return stopRecording(true);
    case 'flow-step': {
      // From the pill (its tab) or the toolbar menu (no tab: the flow's own tab).
      const s = await flowSession();
      if (!s || (sender.tab && sender.tab.id !== s.tabId)) return;
      await takeStep(sender.tab ?? (await browser.tabs.get(s.tabId)));
      return;
    }
    case 'flow-undo':
      return undoStep();
    case 'open-flow':
      return openFlow(msg.id, sender.tab);
    case 'flow-status':
      return { ...(await flowState()), allowed: await browser.permissions.contains(ALL_SITES) };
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
      return openLibrary(sender.tab, msg.leave);
    case 'leave-page': {
      // Done in the editor: close it and go back to the tab it was opened from; else the Library.
      const me = sender.tab;
      if (!me?.id) return;
      const back = me.openerTabId !== undefined ? await browser.tabs.get(me.openerTabId).catch(() => undefined) : undefined;
      if (back?.id === undefined) return openLibrary(me, true);
      await browser.tabs.update(back.id, { active: true });
      await browser.tabs.remove(me.id);
      return;
    }
    case 'open-diagnostics':
      return openPage('/lab.html', sender.tab, { samePage: true });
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
  markMoment(tab.id);
  let result: { blob: Blob; scale: number; m: PageMetrics };
  try {
    result = await fullPageB(tab, target);
  } catch (e) {
    await log({ spike: 'full-page-B', ok: false, detail: `Falling back to A: ${String(e)}`, url: tab.url });
    result = await fullPageA(tab, target);
  }
  const { blob, scale, m } = result;
  const sensitive = toImage(m.found, { x: 0, y: 0, width: m.clip.width, height: m.scrollHeight }, scale);
  const { capture, rendered, hidden, flowStep } = await store(blob, { ...meta, scale }, sensitive, tab.id);
  return { id: capture.id, dataUrl: await blobToDataUrl(rendered), ms: Math.round(performance.now() - t0), hidden, flowStep };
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
