// While a flow records (SPEC §7): logs what you do between captures and shows the flow pill.
// Registered on every page only while a flow is on, and it acts only in the flow's own tab.
// It never records values of passwords or anything that looks like a secret or personal data.

import type { FlowAction } from '@/lib/flows';
import { findSensitive, isPasswordLike } from '@/lib/redact';

declare global {
  interface Window {
    __prismFlow?: boolean;
    // Called by the capture overlay (same extension world) right before a snapshot, so typing that
    // hasn't been committed yet still lands in this step.
    __prismFlowFlush?: () => void;
  }
}

type State = { active: boolean; name?: string; steps?: number; key?: string; added?: { n: number; thumb: string } };

export default defineUnlistedScript(() => {
  if (window.top !== window || window.__prismFlow) return;
  window.__prismFlow = true;
  void start();
});

const send = <T = any>(msg: object) => browser.runtime.sendMessage({ to: 'bg', ...msg }) as Promise<T>;
const log = (action: FlowAction) => void send({ type: 'flow-event', action });

async function start() {
  const state = await send<State>({ type: 'flow-hello' });
  if (!state?.active) return; // another tab, or the flow has ended
  const pill = mountPill(state);
  const stop = listen();
  browser.runtime.onMessage.addListener((msg: { type: string } & State) => {
    if (msg.type === 'flow-state') pill.update(msg);
    if (msg.type === 'flow-ended') {
      stop();
      pill.remove();
      window.__prismFlow = false;
    }
  });
}

// ── what you did ─────────────────────────────────────────────────────────────

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const short = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
const ours = (el: Element | null) => !!el?.closest('prism-overlay, prism-flow-pill');

// A readable name for a control, roughly what a screen reader would announce.
function nameOf(el: Element): string {
  const aria = clean(el.getAttribute('aria-label'));
  if (aria) return short(aria);
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const t = clean(by.split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(' '));
    if (t) return short(t);
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
    const label = clean(el.labels?.[0]?.innerText);
    if (label) return short(label);
    const ph = 'placeholder' in el ? clean(el.placeholder) : '';
    if (ph) return short(ph);
    if (el instanceof HTMLInputElement && /^(submit|button)$/.test(el.type) && el.value) return short(el.value);
    return short(clean(el.name) || clean(el.id) || el.type || el.tagName.toLowerCase());
  }
  if (el instanceof HTMLImageElement && el.alt) return short(clean(el.alt));
  const text = clean((el as HTMLElement).innerText);
  if (text) return short(text);
  const title = clean(el.getAttribute('title'));
  return title ? short(title) : el.tagName.toLowerCase();
}

const INTERACTIVE =
  'a, button, summary, label, input, select, textarea, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="switch"], [contenteditable=""], [contenteditable="true"]';

const isText = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && /^(text|email|password|search|tel|url|number|)$/.test(el.type));

// Values are kept only when they can't be sensitive: no passwords, secrets, emails, phones, cards.
function typed(el: HTMLInputElement | HTMLTextAreaElement): FlowAction {
  const label = nameOf(el);
  if ((el instanceof HTMLInputElement && isPasswordLike(el)) || findSensitive(el.value).length) return { kind: 'type', label, masked: true };
  return { kind: 'type', label, value: el.value.slice(0, 200) };
}

function listen() {
  const dirty = new Set<HTMLInputElement | HTMLTextAreaElement>();
  const flush = () => {
    for (const el of dirty) log(typed(el));
    dirty.clear();
  };
  window.__prismFlowFlush = flush;

  const onClick = (e: MouseEvent) => {
    const t = e.target as Element;
    if (ours(t)) return;
    const el = t.closest(INTERACTIVE);
    if (!el) return; // a click on plain page background isn't a step anyone would describe
    if (isText(el)) return; // clicking into a field is part of typing in it
    flush();
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) return; // logged on change
    log({ kind: 'click', label: nameOf(el) });
  };
  const onInput = (e: Event) => {
    const t = e.target as Element;
    if (!ours(t) && isText(t)) dirty.add(t);
  };
  const onChange = (e: Event) => {
    const t = e.target as Element;
    if (ours(t)) return;
    if (t instanceof HTMLSelectElement) log({ kind: 'select', label: nameOf(t), value: clean(t.selectedOptions[0]?.text) });
    else if (t instanceof HTMLInputElement && (t.type === 'checkbox' || t.type === 'radio')) log({ kind: 'check', label: nameOf(t), checked: t.checked });
    else if (isText(t) && dirty.has(t)) {
      dirty.delete(t);
      log(typed(t));
    }
  };
  const onSubmit = (e: SubmitEvent) => {
    flush();
    const form = e.target as HTMLFormElement;
    log({ kind: 'submit', label: e.submitter ? nameOf(e.submitter) : clean(form.getAttribute('aria-label')) || clean(form.name) || 'form' });
  };

  // Page changes: real loads report themselves on start; single-page apps are noticed by polling.
  let url = location.href;
  log({ kind: 'nav', url, title: document.title });
  const poll = setInterval(() => {
    if (location.href === url) return;
    flush();
    url = location.href;
    log({ kind: 'nav', url, title: document.title });
  }, 500);

  const opts = { capture: true };
  addEventListener('click', onClick, opts);
  addEventListener('input', onInput, opts);
  addEventListener('change', onChange, opts);
  addEventListener('submit', onSubmit as EventListener, opts);
  addEventListener('pagehide', flush, opts);
  return () => {
    flush();
    window.__prismFlowFlush = undefined;
    clearInterval(poll);
    removeEventListener('click', onClick, opts);
    removeEventListener('input', onInput, opts);
    removeEventListener('change', onChange, opts);
    removeEventListener('submit', onSubmit as EventListener, opts);
    removeEventListener('pagehide', flush, opts);
  };
}

// ── the flow pill ────────────────────────────────────────────────────────────

const PILL_CSS = /* css */ `
:host { all: initial; }
.pill {
  position: fixed; left: 16px; bottom: 16px; z-index: 2147483646;
  display: flex; align-items: center; gap: 2px; padding: 4px 4px 4px 12px;
  font: 13px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif; color: #ECECF1;
  background: #17171D; border: 1px solid #26262E; border-radius: 999px; box-shadow: 0 8px 24px rgba(0,0,0,.35);
  animation: in 120ms cubic-bezier(.2,.8,.2,1);
}
@keyframes in { from { opacity: 0; transform: translateY(8px); } }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #FF3B30; margin-right: 8px; animation: pulse 1s ease-in-out infinite alternate; }
@keyframes pulse { to { opacity: .35; } }
.label { margin-right: 8px; white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
.label b { font-weight: 600; }
.muted { color: #8B8B97; }
button {
  all: unset; cursor: pointer; height: 28px; min-width: 28px; padding: 0 10px; box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border-radius: 999px; font-weight: 500; color: #ECECF1; transition: background 80ms;
}
button:hover:not(:disabled) { background: #1F1F27; }
button:disabled { opacity: .35; cursor: default; }
button:focus-visible { outline: 2px solid #6B8AFF; outline-offset: 1px; }
button.step { background: #6B8AFF; color: #0E0E12; font-weight: 600; }
button.step:hover:not(:disabled) { background: #8AA2FF; }
button.step kbd { color: inherit; border-color: rgba(14,14,18,.35); }
.added { display: flex; align-items: center; gap: 8px; margin-right: 6px; animation: in 120ms cubic-bezier(.2,.8,.2,1); }
.added[hidden] { display: none; }
.added img { width: 44px; height: 28px; object-fit: cover; object-position: top; border-radius: 4px; border: 1px solid #26262E; }
.added button { padding: 0 8px; color: #8B8B97; }
kbd { font: 10px/1 ui-monospace, SFMono-Regular, Menlo, monospace; color: #8B8B97; padding: 1px 4px; border: 1px solid #26262E; border-radius: 4px; }
.sep { width: 1px; height: 16px; background: #26262E; margin: 0 2px; }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
`;

function mountPill(initial: State) {
  const host = document.createElement('prism-flow-pill');
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>${PILL_CSS}</style>
<div class="pill" role="status" aria-label="Prism flow recording">
  <i class="dot"></i><span class="label"></span>
  <span class="added" hidden><img alt=""><button class="undo" title="Take this step back">Undo</button></span>
  <button class="step" title="Add the page as it is now as the next step">+ Step <kbd></kbd></button>
  <span class="sep"></span>
  <button class="stop" title="Finish and see the flow (Alt+Shift+F)">Done</button>
</div>`;
  document.documentElement.append(host);
  const $ = (s: string) => root.querySelector(s) as HTMLElement;
  const label = $('.label');
  const added = $('.added');
  const key = $('.step kbd');
  let addedTimer: ReturnType<typeof setTimeout> | undefined;

  const update = (s: State) => {
    const n = s.steps ?? 0;
    label.innerHTML = `<b>${escape(s.name || 'Flow')}</b> <span class="muted">· ${n === 0 ? 'press + Step at each screen' : `${n} step${n === 1 ? '' : 's'}`}</span>`;
    key.textContent = s.key ?? '';
    key.hidden = !s.key;
    // The step just taken, briefly, with a way to take it back.
    clearTimeout(addedTimer);
    if (s.added) {
      (added.querySelector('img') as HTMLImageElement).src = s.added.thumb;
      added.hidden = false;
      addedTimer = setTimeout(() => (added.hidden = true), 4000);
    } else added.hidden = true;
  };
  update(initial);

  $('.step').onclick = () => void send({ type: 'flow-step' });
  $('.undo').onclick = () => void send({ type: 'flow-undo' });
  $('.stop').onclick = () => void send({ type: 'flow-stop' });
  return { update, remove: () => host.remove() };
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
