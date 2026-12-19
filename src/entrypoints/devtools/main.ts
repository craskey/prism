// Prism's DevTools page (SPEC §9). Chrome loads it only while DevTools is open on a tab, and only
// for that tab. It hands the background exactly what DevTools' Network panel holds (getHAR), plus the
// response text of API calls, read as they finish (the HAR itself has no bodies). No UI.

import type { HarEntry } from '@/lib/devsnap';
import { MAX_BODY } from '@/lib/devsnap';

const BODY_TYPES = new Set(['fetch', 'xhr', 'document']);
const MAX_BODIES = 300;

const tabId = browser.devtools.inspectedWindow.tabId;
const bodies = new Map<string, string>(); // `${startedDateTime} ${url}` → response text
const key = (e: { startedDateTime: string; request: { url: string } }) => `${e.startedDateTime} ${e.request.url}`;

browser.devtools.network.onRequestFinished.addListener((req) => {
  const r = req as typeof req & HarEntry;
  if (!BODY_TYPES.has(r._resourceType ?? '')) return;
  if ((r.response.content?.mimeType ?? '').startsWith('image/')) return;
  req.getContent((content: string, encoding: string) => {
    if (!content || encoding === 'base64') return;
    bodies.set(key(r), content.length > MAX_BODY ? content.slice(0, MAX_BODY) : content);
    if (bodies.size > MAX_BODIES) bodies.delete(bodies.keys().next().value!);
  });
});
// DevTools clears its Network panel on navigation (unless "Preserve log"); getHAR follows it.

// The background asks over a port named after the tab; the port's life is DevTools' life.
const port = browser.runtime.connect({ name: `prism-devtools:${tabId}` });
port.onMessage.addListener((msg: { type: string; id: number }) => {
  if (msg.type !== 'har') return;
  browser.devtools.network.getHAR((log) => {
    const entries = (log.entries as unknown as HarEntry[]).map((e) => {
      const body = bodies.get(key(e));
      return body ? { ...e, _body: body } : e;
    });
    port.postMessage({ type: 'har', id: msg.id, entries });
  });
});
