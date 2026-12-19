// Loads the test build of Prism into Chromium and exposes helpers that do what a human would
// (press the shortcut) through the background's test hook (`__prismTest`, test mode only).

import { test as base, chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SpikeEntry } from '../src/lib/messages';

export const PARENT = 'http://localhost:5174';
export const CHILD_ORIGIN = 'http://127.0.0.1:5175';
// Code passed to sw.evaluate runs inside the extension, where `chrome` exists.
declare const chrome: any;

const EXT = fileURLToPath(new URL('../.output/chrome-mv3-test', import.meta.url));

type Pixel = [number, number, number, number];
export type LatestImage = { width: number; height: number; pixel(x: number, y: number): Promise<Pixel> };

type Prism = {
  sw: Worker;
  open(page: Page): Promise<void>;
  log(): Promise<SpikeEntry[]>;
  waitForLog(spike: SpikeEntry['spike'], after: number, timeout?: number): Promise<SpikeEntry>;
  latest(): Promise<LatestImage>;
  repeat(page: Page): Promise<void>;
  clipboardTypes(page: Page): Promise<string[]>;
};

export const test = base.extend<{ context: BrowserContext; page: Page; prism: Prism }>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), 'prism-')), {
      channel: 'chromium',
      headless: true,
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
      args: [
        `--disable-extensions-except=${EXT}`,
        `--load-extension=${EXT}`,
        // A fake camera and mic that never ask: for the recording bubble and voice-over.
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: PARENT });
    await use(context);
    await context.close();
  },

  page: async ({ context }, use) => {
    await use(await context.newPage());
  },

  prism: async ({ context }, use) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));

    const log = async () =>
      ((await sw.evaluate(() => (globalThis as any).__prismTest.listLog())) as SpikeEntry[]).sort((a, b) => a.at - b.at);

    const tabId = (page: Page) =>
      sw.evaluate(async (url) => (await chrome.tabs.query({})).find((t: { url?: string }) => t.url === url)!.id!, page.url());

    await use({
      sw,
      log,
      async open(page) {
        const id = await tabId(page);
        const before = Date.now();
        await sw.evaluate(async (t) => (globalThis as any).__prismTest.openOverlay(await chrome.tabs.get(t), Date.now()), id);
        await this.waitForLog('latency', before - 1);
      },
      async waitForLog(spike, after, timeout = 15_000) {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
          const hit = (await log()).find((e) => e.spike === spike && e.at > after);
          if (hit) return hit;
          await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error(`No "${spike}" result within ${timeout} ms`);
      },
      async latest() {
        const size = await sw.evaluate(async () => {
          const bmp = await createImageBitmap(((await (globalThis as any).__prismTest.latestCapture()) as { blob: Blob }).blob);
          return { width: bmp.width, height: bmp.height };
        });
        return {
          ...size,
          pixel: (x, y) =>
            sw.evaluate(
              async ([px, py]) => {
                const bmp = await createImageBitmap(((await (globalThis as any).__prismTest.latestCapture()) as { blob: Blob }).blob);
                const c = new OffscreenCanvas(1, 1).getContext('2d')!;
                c.drawImage(bmp, px, py, 1, 1, 0, 0, 1, 1);
                return [...c.getImageData(0, 0, 1, 1).data] as Pixel;
              },
              [x, y] as [number, number],
            ),
        };
      },
      async repeat(page) {
        const id = await tabId(page);
        await sw.evaluate(async (t) => (globalThis as any).__prismTest.repeatLastArea(await chrome.tabs.get(t)), id);
      },
      clipboardTypes: (page) => page.evaluate(async () => (await navigator.clipboard.read()).flatMap((i) => [...i.types])),
    });
  },
});

export { expect } from '@playwright/test';
