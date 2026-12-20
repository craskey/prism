// Product images for the store listing and the website (1280×800). Opt-in: MARKETING=<output dir>.
// Drives the real extension on a demo app (e2e/pages/demo-billing.html).

import { PARENT, expect, test } from './fixtures';
import type { Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

declare const chrome: any;
const OUT = process.env.MARKETING;
const DEMO = `${PARENT}/demo-billing.html`;
test.skip(!OUT, 'set MARKETING=<dir> to render marketing images');

const ext = (prism: any) => `chrome-extension://${new URL(prism.sw.url()).host}`;
const shot = (p: Page, name: string) => p.screenshot({ path: join(OUT!, `${name}.png`) });

async function capture(page: Page, prism: any) {
  await page.waitForTimeout(200);
  await prism.open(page);
  const t = Date.now();
  await page.keyboard.press('Enter');
  await prism.waitForLog('clipboard', t);
  return prism.sw.evaluate(() => (globalThis as any).__prismTest.latestCapture());
}

// What DevTools' Network panel would hold on the demo page (tests can't open DevTools).
function demoHar(now: number) {
  const e = (path: string, type: string, status: number, ago: number, time: number, size: number, extra: object = {}) => ({
    startedDateTime: new Date(now - ago).toISOString(),
    time,
    request: { method: 'GET', url: `${PARENT}${path}`, headers: [{ name: 'Accept', value: '*/*' }] },
    response: { status, statusText: status === 200 ? 'OK' : status === 404 ? 'Not Found' : 'Error', headers: [{ name: 'Content-Type', value: type === 'fetch' ? 'application/json' : 'text/html' }], content: { mimeType: type === 'fetch' ? 'application/json' : 'text/html' }, _transferSize: size },
    _resourceType: type,
    ...extra,
  });
  return [
    e('/demo-billing.html', 'document', 200, 4200, 38, 5120),
    e('/assets/app-4f2c1.js', 'script', 200, 4100, 112, 184_320),
    e('/assets/app-9a7e0.css', 'stylesheet', 200, 4100, 46, 22_528),
    e('/api/invoices?month=2026-12', 'fetch', 200, 3600, 184, 3_410, { _body: '{"invoices":[{"id":"INV-2041","amount":4200,"status":"due"}],"total":128}' }),
    e('/api/me', 'fetch', 200, 3500, 92, 612),
    e('/api/payments/charge?invoice=INV-2041', 'fetch', 404, 900, 61, 233, { _body: '{"error":"route_not_found","message":"No handler for GET /api/payments/charge"}' }),
  ];
}

test('render store and website images', async ({ page, prism, context }) => {
  test.setTimeout(240_000);
  await mkdir(OUT!, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(DEMO);

  // 1 · The capture overlay, mid-drag over the stats row.
  await page.waitForTimeout(300);
  await prism.open(page);
  await page.mouse.move(250, 105);
  await page.mouse.down();
  await page.mouse.move(700, 190, { steps: 6 });
  await page.mouse.move(1246, 232, { steps: 8 });
  await page.waitForTimeout(200);
  await shot(page, 'overlay');
  await page.mouse.up();
  await prism.waitForLog('clipboard', Date.now() - 5000);
  await page.keyboard.press('Escape');

  // 2 · The bug: Pay fails. DevTools "open": the screenshot keeps console + network.
  await page.click('#pay');
  await expect(page.locator('#toast')).toBeVisible();
  await page.waitForTimeout(200);
  await prism.sw.evaluate(async ({ url, entries }: any) => {
    const [tab] = await chrome.tabs.query({ url });
    (globalThis as any).__prismTest.fakeDevtools(tab.id, entries);
  }, { url: DEMO, entries: demoHar(Date.now()) });
  const t = Date.now();
  const bug = await capture(page, prism);
  await prism.waitForLog('devtools', t);
  await page.waitForTimeout(400);
  await shot(page, 'thumbnail');

  // 3 · Editor: annotate the failure, then the console drawer.
  const ed = await context.newPage();
  await ed.setViewportSize({ width: 1280, height: 800 });
  await ed.goto(`${ext(prism)}/editor.html#${bug.id}`);
  const svg = ed.locator('svg[role="img"]');
  await svg.waitFor();
  const b = (await svg.boundingBox())!;
  const at = (x: number, y: number) => ({ x: b.x + (x / 1280) * b.width, y: b.y + (y / 800) * b.height });
  const drag = async (p: { x: number; y: number }, q: { x: number; y: number }) => {
    await ed.mouse.move(p.x, p.y);
    await ed.mouse.down();
    await ed.mouse.move(q.x, q.y, { steps: 6 });
    await ed.mouse.up();
  };
  await ed.keyboard.press('b');
  await drag(at(898, 712), at(1262, 776)); // the toast
  await ed.keyboard.press('a');
  await drag(at(760, 560), at(890, 712));
  await ed.keyboard.press('n');
  const p1 = at(1200, 70);
  await ed.mouse.click(p1.x, p1.y); // ① on "Pay selected"
  await ed.keyboard.press('v');
  await ed.mouse.click(5, 790);
  await ed.getByRole('button', { name: /errors/ }).click();
  await ed.waitForTimeout(400);
  await shot(ed, 'editor-console');
  const panel = ed.getByRole('region', { name: 'Console and network' });
  await panel.getByRole('tab', { name: /Network/ }).click();
  await panel.getByRole('radio', { name: 'All' }).click();
  await panel.getByRole('row', { name: /charge/ }).click();
  await ed.waitForTimeout(300);
  await shot(ed, 'editor-network');
  await ed.keyboard.press('Escape');
  await ed.close();

  // 4 · A flow: open the page, pay, see the error.
  await page.reload();
  await prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    await (globalThis as any).__prismTest.startFlow(tab);
  }, DEMO);
  const step = async () => {
    await page.waitForTimeout(300);
    const s = Date.now();
    await prism.sw.evaluate(async (url: string) => {
      const [tab] = await chrome.tabs.query({ url });
      await (globalThis as any).__prismTest.takeStep(tab);
    }, DEMO);
    await prism.waitForLog('clipboard', s);
  };
  await step();
  await page.click('#pay');
  await expect(page.locator('#toast')).toBeVisible();
  await step();
  await page.waitForTimeout(400);
  await shot(page, 'flow-pill');
  const fp = context.waitForEvent('page');
  await prism.sw.evaluate(() => (globalThis as any).__prismTest.stopFlow());
  const flowPage = await fp;
  await flowPage.setViewportSize({ width: 1280, height: 800 });
  await flowPage.getByRole('button', { name: /Invoices/ }).first().waitFor();
  await flowPage.getByRole('button', { name: /Invoices/ }).first().click();
  await flowPage.keyboard.press('Meta+a');
  await flowPage.keyboard.type('Paying an invoice fails');
  await flowPage.keyboard.press('Enter');
  await flowPage.waitForTimeout(600);
  await shot(flowPage, 'flow');
  await flowPage.close();

  // 5 · A recording: the demo page filmed by Playwright, loaded into Prism as a video.
  const vdir = join(OUT!, '.video');
  const browser = await chromium.launch();
  const vctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: vdir, size: { width: 1280, height: 800 } } });
  const vp = await vctx.newPage();
  await vp.goto(DEMO);
  await vp.waitForTimeout(800);
  await vp.mouse.move(640, 400, { steps: 10 });
  await vp.mouse.move(1180, 70, { steps: 20 });
  await vp.click('#pay');
  await vp.waitForTimeout(2500);
  const vpath = await vp.video()!.path();
  await vctx.close();
  await browser.close();
  const webm = (await readFile(vpath)).toString('base64');
  const videoId = await prism.sw.evaluate(
    async ({ b64, url }: { b64: string; url: string }) => {
      const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'video/webm' });
      // Poster: the first frame, like the recorder takes.
      const db: IDBDatabase = await new Promise((r) => {
        const q = indexedDB.open('prism');
        q.onsuccess = () => r(q.result);
      });
      const shotCap = await (globalThis as any).__prismTest.latestCapture();
      const id = crypto.randomUUID();
      const rec = {
        ...shotCap,
        id,
        kind: 'video',
        createdAt: Date.now(),
        url,
        pageTitle: 'Invoices · Northwind',
        heading: 'Paying an invoice fails',
        title: 'Paying an invoice fails',
        blob,
        ocrText: '',
        ocrLines: [],
        flowId: undefined,
        dev: undefined,
        edit: undefined,
        video: { duration: 4, mime: 'video/webm' },
      };
      await new Promise((r) => {
        const q = db.transaction('captures', 'readwrite').objectStore('captures').put(rec);
        q.onsuccess = r;
      });
      return id;
    },
    { b64: webm, url: DEMO },
  );
  const vpPage = await context.newPage();
  await vpPage.setViewportSize({ width: 1280, height: 800 });
  await vpPage.goto(`${ext(prism)}/video.html#${videoId}`);
  const v = vpPage.locator('video');
  await expect.poll(() => v.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(2);
  await v.evaluate((el: HTMLVideoElement) => (el.currentTime = 1.2));
  await vpPage.waitForTimeout(300);
  await vpPage.keyboard.press('i');
  await v.evaluate((el: HTMLVideoElement) => (el.currentTime = 3.2));
  await vpPage.waitForTimeout(500);
  await shot(vpPage, 'video');
  await vpPage.close();

  // 6 · The Library with all of it.
  const lib = await context.newPage();
  await lib.setViewportSize({ width: 1280, height: 800 });
  await lib.goto(`${ext(prism)}/library.html`);
  await expect(lib.getByRole('option').first()).toBeVisible();
  await lib.waitForTimeout(800);
  await shot(lib, 'library');
  await writeFile(join(OUT!, 'README.txt'), 'Rendered by e2e/marketing.spec.ts (MARKETING=<dir>).\n');
});
