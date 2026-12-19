// Console + network snapshot with a screenshot (SPEC §9): only when DevTools is open on the tab.
// The console part is real (Chrome's own record, read through the debugger). The Network part comes
// from Prism's DevTools page, which tests can't open, so the test hands Prism a DevTools-style list.

import { PARENT, expect, test } from './fixtures';
import type { Page } from '@playwright/test';

declare const chrome: any;
const BUGGY = `${PARENT}/buggy.html`;

const har = (url: string, status: number, at: number, extra: object = {}) => ({
  startedDateTime: new Date(at).toISOString(),
  time: 42,
  request: { method: 'GET', url, headers: [{ name: 'Authorization', value: 'Bearer abc' }, { name: 'Accept', value: '*/*' }] },
  response: { status, statusText: status === 404 ? 'Not Found' : 'OK', headers: [{ name: 'Content-Type', value: 'text/plain' }], content: { mimeType: 'text/plain' }, _transferSize: 120 },
  _resourceType: 'fetch',
  ...extra,
});

async function devtoolsOpen(prism: any, page: Page, on: boolean) {
  const now = Date.now();
  await prism.sw.evaluate(
    async ({ url, entries }: { url: string; entries: unknown[] | null }) => {
      const [tab] = await chrome.tabs.query({ url });
      (globalThis as any).__prismTest.fakeDevtools(tab.id, entries);
    },
    { url: page.url(), entries: on ? [har(`${PARENT}/buggy.html`, 200, now - 2000, { _resourceType: 'document' }), har(`${PARENT}/api/missing?token=t0k3n`, 404, now - 1500, { _body: 'not found' })] : null },
  );
}

async function capture(page: Page, prism: any, between?: () => Promise<void>) {
  await page.waitForTimeout(200);
  await prism.open(page);
  await between?.();
  const t = Date.now();
  await page.keyboard.press('Enter');
  await prism.waitForLog('clipboard', t);
  return t;
}

test('DevTools open: the screenshot keeps console + network as they were, masked, and they read like DevTools', async ({ page, prism, context }) => {
  await page.goto(BUGGY);
  await page.waitForTimeout(300); // the uncaught error fires right after load
  await devtoolsOpen(prism, page, true);
  // Logged after the moment the picture was frozen: not part of the snapshot.
  const t = await capture(page, prism, () => page.evaluate(() => console.log('after the capture moment')));
  const done = await prism.waitForLog('devtools', t);
  expect(done.ok).toBe(true);
  // As DevTools shows them: console.error, the uncaught error, and Chrome's own "Failed to load
  // resource: 404" for /api/missing and for the page's missing favicon.
  expect(done.detail).toMatch(/4 errors · 1 failed$/);

  const cap = await prism.sw.evaluate(() => (globalThis as any).__prismTest.latestCapture());
  const texts = cap.dev.console.map((c: any) => `${c.level}: ${c.text}`);
  expect(texts).toContain('log: Checkout loaded with 3 items');
  expect(texts).toContain('info: Using key ****');
  expect(texts).toContain('warn: Deprecated: cart.total() will be removed');
  expect(texts).toContain("error: Save failed {id: 7, reason: 'timeout'}");
  expect(texts.some((x: string) => /^error: Uncaught TypeError: Cannot read properties of undefined \(reading 'id'\)/.test(x))).toBe(true);
  expect(texts).toContain('error: Failed to load resource: the server responded with a status of 404 (Not Found)');
  expect(texts.join('\n')).not.toContain('after the capture moment');
  const saveFailed = cap.dev.console.find((c: any) => c.text.startsWith('Save failed'));
  expect(saveFailed.source).toMatch(/buggy\.html:\d+:\d+$/);
  expect(saveFailed.stack).toContain('at save');
  // Network: secrets masked, auth headers gone.
  const failed = cap.dev.network.find((n: any) => n.status === 404);
  expect(failed.url).toBe(`${PARENT}/api/missing?token=****`);
  expect(failed.reqHeaders).toEqual([['Accept', '*/*']]);
  expect(failed.response).toBe('not found');

  // The editor: a badge, then the drawer.
  const editor = await context.newPage();
  await editor.goto(`chrome-extension://${new URL(prism.sw.url()).host}/editor.html#${cap.id}`);
  const badge = editor.getByRole('button', { name: '4 errors · 1 failed' });
  await expect(badge).toBeVisible();
  await badge.click();
  const panel = editor.getByRole('region', { name: 'Console and network' });
  await expect(panel.getByText("Save failed {id: 7, reason: 'timeout'}")).toBeVisible();
  await panel.getByText("Save failed {id: 7, reason: 'timeout'}").click();
  await expect(panel.locator('pre.stack')).toContainText('at save');

  // Copy for issue.
  await panel.getByRole('button', { name: 'Copy for issue' }).click();
  await expect(editor.getByRole('status')).toHaveText('Copied errors and failed requests. Paste into an issue.');
  await page.bringToFront();
  const md = await page.evaluate(() => navigator.clipboard.readText());
  await editor.bringToFront();
  expect(md).toContain('### Console errors (4)');
  expect(md).toContain('- `GET /api/missing?token=****` → **404** Not Found');

  // Network tab: the failed request; its response.
  await panel.getByRole('tab', { name: /Network/ }).click();
  await panel.getByRole('row', { name: /missing/ }).click();
  // A failed request opens on its response: that's usually where the reason is.
  await expect(panel.locator('pre')).toHaveText('not found');
  await panel.getByRole('tab', { name: 'Headers' }).click();
  await expect(panel.getByText('Cookies and authorization headers are never stored.')).toBeVisible();

  // Save HAR.
  await editor.evaluate(() => {
    (globalThis as any).chrome.downloads.download = async (o: { url: string; filename: string }) => {
      (globalThis as any).__har = { filename: o.filename, json: JSON.parse(await (await fetch(o.url)).text()) };
      return 1;
    };
  });
  await panel.getByRole('button', { name: 'Save HAR' }).click();
  await expect.poll(() => editor.evaluate(() => (globalThis as any).__har?.filename)).toBe('Checkout.har');
  const harOut = await editor.evaluate(() => (globalThis as any).__har.json);
  expect(harOut.log.entries.map((e: any) => e.response.status)).toEqual([200, 404]);
});

test('DevTools closed: a plain screenshot, no debugger, nothing kept', async ({ page, prism }) => {
  await page.goto(BUGGY);
  await devtoolsOpen(prism, page, false);
  const t = await capture(page, prism);
  await page.waitForTimeout(800);
  expect((await prism.log()).some((e: any) => e.spike === 'devtools' && e.at > t)).toBe(false);
  const cap = await prism.sw.evaluate(() => (globalThis as any).__prismTest.latestCapture());
  expect(cap.dev).toBeUndefined();
});
