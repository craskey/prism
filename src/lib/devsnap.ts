// Console + network snapshot kept with a screenshot (SPEC §9). Taken only from tabs with DevTools
// open: network exactly as DevTools' Network panel has it (via Prism's DevTools page), console exactly
// as Chrome holds it (read with the debugger for a moment after the capture). Both are cut at the
// moment the screenshot was taken, and secrets are masked before anything is stored.

import { findSensitive } from './redact';

export type ConsoleLevel = 'error' | 'warn' | 'info' | 'log' | 'debug';
export type ConsoleEntry = {
  level: ConsoleLevel;
  text: string;
  at: number; // ms since epoch
  source?: string; // url:line:col
  stack?: string;
  origin?: string; // where Chrome says it came from: 'network', 'security', 'violation'… (browser messages)
};

export type NetEntry = {
  url: string;
  method: string;
  status: number; // 0 = failed (no response)
  statusText: string;
  type: string; // document, fetch, xhr, script, stylesheet, image…
  mime: string;
  size: number; // bytes transferred (-1 unknown)
  start: number; // ms since epoch
  time: number; // ms
  reqHeaders: [string, string][];
  resHeaders: [string, string][];
  payload?: string;
  response?: string;
  error?: string;
};

export type DevSnapshot = {
  at: number;
  pageUrl: string;
  console: ConsoleEntry[];
  network: NetEntry[];
  counts: { errors: number; warnings: number; failed: number };
};

export const MAX_BODY = 64 * 1024;
const MAX_CONSOLE = 1000;
const MAX_NET = 1500;
const MAX_TEXT = 8 * 1024;

// ── masking ──────────────────────────────────────────────────────────────────

const SECRET_HEADERS = /^(cookie|set-cookie|authorization|proxy-authorization|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token|api-key)$/i;
const SECRET_PARAMS = /(token|secret|password|passwd|pwd|api[-_]?key|auth|session|sig(nature)?|code|key)$/i;
const MASK = '****';

// Secrets, emails, phones and card numbers inside any text.
export function maskText(s: string): string {
  const hits = findSensitive(s);
  if (!hits.length) return s;
  let out = '';
  let i = 0;
  for (const h of hits.sort((a, b) => a.start - b.start)) {
    out += s.slice(i, h.start) + MASK;
    i = h.end;
  }
  return out + s.slice(i);
}

export function maskUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const [k] of [...u.searchParams]) if (SECRET_PARAMS.test(k)) u.searchParams.set(k, MASK);
    if (u.password) u.password = MASK;
    return maskText(u.toString().replaceAll(encodeURIComponent(MASK), MASK));
  } catch {
    return maskText(url);
  }
}

export const maskHeaders = (h: { name: string; value: string }[] = []): [string, string][] =>
  h.filter((x) => !SECRET_HEADERS.test(x.name)).map((x) => [x.name, maskText(x.value)]);

const cap = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}… (${Math.round(s.length / 1024)} KB, cut)` : s);

// ── network: from DevTools' HAR ──────────────────────────────────────────────

export type HarEntry = {
  startedDateTime: string;
  time: number;
  request: { method: string; url: string; headers: { name: string; value: string }[]; postData?: { text?: string } };
  response: { status: number; statusText: string; headers: { name: string; value: string }[]; content?: { mimeType?: string }; _transferSize?: number; bodySize?: number; _error?: string };
  _resourceType?: string;
  _body?: string; // response text Prism's DevTools page read for API calls
};

export function fromHar(entries: HarEntry[], at: number): NetEntry[] {
  return entries
    .filter((e) => Date.parse(e.startedDateTime) <= at)
    .slice(-MAX_NET)
    .map((e) => {
      const status = e.response.status;
      return {
        url: maskUrl(e.request.url),
        method: e.request.method,
        status,
        statusText: e.response.statusText,
        type: e._resourceType ?? 'other',
        mime: e.response.content?.mimeType ?? '',
        size: e.response._transferSize ?? e.response.bodySize ?? -1,
        start: Date.parse(e.startedDateTime),
        time: Math.round(e.time),
        reqHeaders: maskHeaders(e.request.headers),
        resHeaders: maskHeaders(e.response.headers),
        ...(e.request.postData?.text && { payload: cap(maskText(e.request.postData.text), MAX_BODY) }),
        ...(e._body && { response: cap(maskText(e._body), MAX_BODY) }),
        ...((status === 0 || e.response._error) && { error: e.response._error || 'No response' }),
      };
    });
}

export const isFailed = (n: NetEntry) => n.status === 0 || n.status >= 400;

// ── console: from Chrome's own record (CDP Runtime / Log events) ────────────

export type RemoteObject = { type: string; subtype?: string; value?: unknown; description?: string; unserializableValue?: string; objectId?: string; preview?: { properties?: { name: string; value?: string; type: string }[]; overflow?: boolean; subtype?: string } };
type CallFrame = { functionName: string; url: string; lineNumber: number; columnNumber: number };
type StackTrace = { callFrames: CallFrame[] };

const LEVELS: Record<string, ConsoleLevel> = { error: 'error', assert: 'error', warning: 'warn', warn: 'warn', info: 'info', log: 'log', debug: 'debug', verbose: 'debug', trace: 'log', dir: 'log', table: 'log', count: 'log', timeEnd: 'log' };

// An argument the way DevTools prints it on one line.
export function describe(o: RemoteObject): string {
  if (o.type === 'string') return String(o.value);
  if (o.unserializableValue) return o.unserializableValue;
  if (o.type === 'undefined') return 'undefined';
  if (o.type === 'object' && o.subtype === 'null') return 'null';
  if (o.type === 'number' || o.type === 'boolean') return String(o.value);
  if (o.type === 'object' && o.preview?.properties && o.subtype !== 'error') {
    const props = o.preview.properties.map((p) => (o.subtype === 'array' ? p.value : `${p.name}: ${p.type === 'string' ? `'${p.value}'` : p.value}`));
    const inner = `${props.join(', ')}${o.preview.overflow ? ', …' : ''}`;
    return o.subtype === 'array' ? `${o.description ?? 'Array'} [${inner}]` : `{${inner}}`;
  }
  return o.description ?? o.type;
}

// console.log('%s is %o', a, b) and friends; %c styling is dropped.
export function formatArgs(args: RemoteObject[]): string {
  if (!args.length) return '';
  const [first, ...rest] = args;
  if (first!.type !== 'string' || !/%[sdifoOc]/.test(String(first!.value))) return args.map(describe).join(' ');
  let i = 0;
  const head = String(first!.value).replace(/%([sdifoOc])/g, (_, f: string) => {
    const a = rest[i++];
    if (!a) return `%${f}`;
    if (f === 'c') return '';
    if (f === 'd' || f === 'i') return String(Math.trunc(Number(a.value)));
    if (f === 'f') return String(Number(a.value));
    return describe(a);
  });
  return [head, ...rest.slice(i).map(describe)].join(' ');
}

const where = (f?: CallFrame) => (f?.url ? `${f.url}:${f.lineNumber + 1}:${f.columnNumber + 1}` : undefined);
const stackText = (s?: StackTrace) => s?.callFrames.map((f) => `    at ${f.functionName || '(anonymous)'} (${f.url}:${f.lineNumber + 1}:${f.columnNumber + 1})`).join('\n');

export function fromConsoleApi(p: { type: string; args: RemoteObject[]; timestamp: number; stackTrace?: StackTrace }): ConsoleEntry {
  const level = LEVELS[p.type] ?? 'log';
  return {
    level,
    text: p.type === 'assert' ? `Assertion failed: ${formatArgs(p.args)}` : formatArgs(p.args),
    at: p.timestamp,
    source: where(p.stackTrace?.callFrames[0]),
    ...((level === 'error' || level === 'warn' || p.type === 'trace') && p.stackTrace && { stack: stackText(p.stackTrace) }),
  };
}

export function fromException(p: { timestamp: number; exceptionDetails: { text: string; url?: string; lineNumber?: number; columnNumber?: number; exception?: RemoteObject; stackTrace?: StackTrace } }): ConsoleEntry {
  const d = p.exceptionDetails;
  const description = d.exception?.description ?? '';
  // Error descriptions already carry "Message\n    at …"; others get Chrome's own prefix.
  const [first, ...stack] = description.split('\n');
  const text = description ? `${d.text === 'Uncaught' ? 'Uncaught ' : `${d.text} `}${first}` : d.text;
  return {
    level: 'error',
    text,
    at: p.timestamp,
    source: d.url ? `${d.url}:${(d.lineNumber ?? 0) + 1}:${(d.columnNumber ?? 0) + 1}` : where(d.stackTrace?.callFrames[0]),
    ...((stack.length || d.stackTrace) && { stack: stack.length ? stack.join('\n') : stackText(d.stackTrace) }),
  };
}

export function fromLog(p: { entry: { source: string; level: string; text: string; timestamp: number; url?: string; lineNumber?: number; stackTrace?: StackTrace } }): ConsoleEntry {
  const e = p.entry;
  return {
    level: LEVELS[e.level] ?? 'log',
    text: e.text,
    at: e.timestamp,
    origin: e.source,
    source: e.url ? `${e.url}${e.lineNumber !== undefined ? `:${e.lineNumber + 1}` : ''}` : undefined,
    ...(e.stackTrace && { stack: stackText(e.stackTrace) }),
  };
}

// ── the snapshot ─────────────────────────────────────────────────────────────

export function buildSnapshot(at: number, pageUrl: string, consoleRaw: ConsoleEntry[], har: HarEntry[]): DevSnapshot {
  const consoleEntries = consoleRaw
    .filter((c) => c.at <= at + 50)
    .sort((a, b) => a.at - b.at)
    .slice(-MAX_CONSOLE)
    .map((c) => ({
      ...c,
      text: cap(maskText(c.text), MAX_TEXT),
      ...(c.source && { source: maskUrl(c.source) }),
      ...(c.stack && { stack: cap(maskText(c.stack), MAX_TEXT) }),
    }));
  const network = fromHar(har, at);
  return {
    at,
    pageUrl: maskUrl(pageUrl),
    console: consoleEntries,
    network,
    counts: {
      errors: consoleEntries.filter((c) => c.level === 'error').length,
      warnings: consoleEntries.filter((c) => c.level === 'warn').length,
      failed: network.filter(isFailed).length,
    },
  };
}

// ── getting it out ───────────────────────────────────────────────────────────

const short = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`.length > 100 ? `${u.pathname.slice(0, 97)}…` : `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
};

// For an issue: the errors and failed requests, as Markdown.
export function summaryMarkdown(s: DevSnapshot): string {
  const out: string[] = [];
  const errors = s.console.filter((c) => c.level === 'error');
  const failed = s.network.filter(isFailed);
  if (errors.length) {
    out.push(`### Console errors (${errors.length})`, '```');
    for (const e of errors.slice(-20)) out.push(`${e.text}${e.source ? `  (${e.source})` : ''}`);
    out.push('```');
  }
  if (failed.length) {
    out.push(`### Failed requests (${failed.length})`);
    for (const n of failed.slice(-20)) out.push(`- \`${n.method} ${short(n.url)}\` → **${n.status || n.error}**${n.statusText ? ` ${n.statusText}` : ''}`);
  }
  return out.length ? out.join('\n') : 'No console errors or failed requests.';
}

export function consoleText(s: DevSnapshot): string {
  return s.console.map((c) => `[${new Date(c.at).toISOString().slice(11, 23)}] ${c.level.toUpperCase()} ${c.text}${c.source ? `  (${c.source})` : ''}${c.stack ? `\n${c.stack}` : ''}`).join('\n');
}

// HAR 1.2: opens in Chrome DevTools (Network → Import), Charles, Fiddler…
export function toHar(s: DevSnapshot): object {
  const hdr = (h: [string, string][]) => h.map(([name, value]) => ({ name, value }));
  return {
    log: {
      version: '1.2',
      creator: { name: 'Prism', version: '1' },
      pages: [{ startedDateTime: new Date(s.network[0]?.start ?? s.at).toISOString(), id: 'page_1', title: s.pageUrl, pageTimings: {} }],
      entries: s.network.map((n) => ({
        pageref: 'page_1',
        startedDateTime: new Date(n.start).toISOString(),
        time: n.time,
        request: { method: n.method, url: n.url, httpVersion: '', cookies: [], headers: hdr(n.reqHeaders), queryString: [], headersSize: -1, bodySize: n.payload?.length ?? 0, ...(n.payload && { postData: { mimeType: '', text: n.payload } }) },
        response: { status: n.status, statusText: n.statusText, httpVersion: '', cookies: [], headers: hdr(n.resHeaders), content: { size: n.response?.length ?? 0, mimeType: n.mime, ...(n.response && { text: n.response }) }, redirectURL: '', headersSize: -1, bodySize: n.size },
        cache: {},
        timings: { send: 0, wait: n.time, receive: 0 },
        _resourceType: n.type,
      })),
    },
  };
}
