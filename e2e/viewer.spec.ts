// The viewer: a click on a capture's thumbnail shows it large, on the same page.
// Code passed to sw.evaluate runs inside the extension, where `chrome` exists.
declare const chrome: any;

import { PARENT, expect, test } from './fixtures';
import type { Page } from '@playwright/test';

const IFRAME = `${PARENT}/iframe.html`;
const LONG = `${PARENT}/long.html`;
const PICTURE = { x: 1140, y: 660 }; // the thumbnail's picture, bottom-right of a 1280×800 window
const OUTSIDE = { x: 8, y: 400 }; // the dark edge beside the image

// The overlay's shadow root is closed to the page, but an extension may look inside its own.
const look = (page: Page, prism: any) =>
  prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const root = (globalThis as any).chrome.dom.openOrClosedShadowRoot(document.querySelector('prism-overlay'));
        const canvas = root.querySelector('.viewer canvas');
        return {
          open: !!root.querySelector('.viewer'),
          cards: root.querySelectorAll('.thumb:not(.out)').length,
          width: canvas?.getBoundingClientRect().width ?? 0,
          height: canvas?.getBoundingClientRect().height ?? 0,
          left: canvas?.getBoundingClientRect().left ?? 0,
          top: canvas?.getBoundingClientRect().top ?? 0,
          zoom: root.querySelector('.viewer .zoom')?.textContent ?? '',
          scrolled: root.querySelector('.viewer .scroll')?.scrollTop ?? 0,
        };
      },
    });
    return res.result;
  }, page.url()) as Promise<{ open: boolean; cards: number; width: number; height: number; left: number; top: number; zoom: string; scrolled: number }>;

const isOpen = async (page: Page, prism: any) => (await look(page, prism)).open;

async function capture(page: Page, prism: any, key: 'Enter' | 'f' = 'Enter') {
  await prism.open(page);
  const t = Date.now();
  await page.keyboard.press(key);
  await prism.waitForLog('clipboard', t, 30_000);
  await page.waitForTimeout(300); // the thumbnail slides in
}

async function view(page: Page, prism: any) {
  await page.mouse.click(PICTURE.x, PICTURE.y);
  await expect.poll(async () => (await look(page, prism)).width).toBeGreaterThan(400); // drawn and sized
}

test('a click on the thumbnail shows the capture on this page, not in the editor', async ({ page, prism, context }) => {
  await page.goto(IFRAME);
  await capture(page, prism);
  const tabs = context.pages().length;
  await view(page, prism);

  const { width, height } = await look(page, prism);
  expect(width).toBeLessThanOrEqual(1280);
  expect(height).toBeLessThanOrEqual(800);
  expect(width / height).toBeCloseTo(1280 / 800, 1);
  expect(context.pages().length).toBe(tabs);
});

test('Esc closes the viewer first, then the thumbnail', async ({ page, prism }) => {
  await page.goto(IFRAME);
  await capture(page, prism);
  await view(page, prism);

  await page.keyboard.press('Escape');
  expect(await look(page, prism)).toMatchObject({ open: false, cards: 1 });
  await page.keyboard.press('Escape');
  expect(await look(page, prism)).toMatchObject({ open: false, cards: 0 });
});

test('a click outside closes it, a click on the image does not', async ({ page, prism }) => {
  await page.goto(IFRAME);
  await capture(page, prism);
  await view(page, prism);

  await page.mouse.click(640, 400);
  expect(await isOpen(page, prism)).toBe(true); // it zooms in instead, and then fills the window
  await page.mouse.click(640, 400); // back to the whole image, with room beside it
  await page.mouse.click(OUTSIDE.x, OUTSIDE.y);
  expect(await isOpen(page, prism)).toBe(false);
});

test('E opens the viewed capture in the editor', async ({ page, prism, context }) => {
  await page.goto(IFRAME);
  await capture(page, prism);
  const id = (await prism.sw.evaluate(() => (globalThis as any).__prismTest.latestCapture())).id;
  await view(page, prism);

  const editor = context.waitForEvent('page');
  await page.keyboard.press('e');
  expect((await editor).url()).toContain(`/editor.html#${id}`);
  expect(await isOpen(page, prism)).toBe(false);
});

test("the page's own shortcuts stay quiet while it is open", async ({ page, prism }) => {
  await page.goto(IFRAME);
  await page.evaluate(() => {
    (window as any).keys = [];
    addEventListener('keydown', (e) => (window as any).keys.push(e.key));
  });
  const keys = () => page.evaluate(() => (window as any).keys as string[]);
  await capture(page, prism);
  await view(page, prism);

  await page.keyboard.press('x');
  expect(await keys()).not.toContain('x');
  await page.keyboard.press('Escape');
  await page.keyboard.press('x');
  expect(await keys()).toContain('x');
});

test('the viewer is never in the next capture', async ({ page, prism }) => {
  await page.goto(IFRAME);
  await capture(page, prism);
  const before = await prism.latest();
  const at = [Math.round(before.width / 2), Math.round(before.height * 0.95)] as const; // under the dark layer
  const clean = await before.pixel(...at);
  await view(page, prism);

  await page.waitForTimeout(600); // Chrome's 2-captures-per-second window
  await capture(page, prism);
  expect(await isOpen(page, prism)).toBe(false);
  expect(await (await prism.latest()).pixel(...at)).toEqual(clean);
});

test('a full page scrolls inside the viewer, and the page behind stays put', async ({ page, prism }) => {
  await page.goto(LONG);
  await capture(page, prism, 'f');
  await view(page, prism);
  expect((await look(page, prism)).height).toBeGreaterThan(800);

  await page.keyboard.press('PageDown');
  await expect.poll(async () => (await look(page, prism)).scrolled).toBeGreaterThan(0);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('a click zooms in on the spot under the pointer, another click zooms out', async ({ page, prism }) => {
  await page.goto(IFRAME);
  await capture(page, prism);
  await view(page, prism);
  const at = { x: 500, y: 300 };
  const before = await look(page, prism);

  await page.mouse.click(at.x, at.y);
  const zoomed = await look(page, prism);
  expect(zoomed.zoom).toBe('200%');
  expect(zoomed.width).toBeCloseTo(before.width * 2, 0);
  expect(zoomed.height).toBeCloseTo(before.height * 2, 0);
  // The same part of the image is still under the pointer, to within 2 px.
  const now = { x: zoomed.left + ((at.x - before.left) / before.width) * zoomed.width, y: zoomed.top + ((at.y - before.top) / before.height) * zoomed.height };
  expect(Math.abs(now.x - at.x)).toBeLessThan(2);
  expect(Math.abs(now.y - at.y)).toBeLessThan(2);

  await page.mouse.click(at.x, at.y);
  expect(await look(page, prism)).toMatchObject({ zoom: '100%', width: before.width });
});

test('a drag moves the zoomed image and does not zoom out', async ({ page, prism }) => {
  await page.goto(IFRAME);
  await capture(page, prism);
  await view(page, prism);
  await page.mouse.click(640, 400);
  const before = await look(page, prism);

  await page.mouse.move(640, 400);
  await page.mouse.down();
  await page.mouse.move(540, 340, { steps: 5 });
  await page.mouse.up();
  const after = await look(page, prism);
  expect(after.zoom).toBe('200%');
  expect(Math.abs(after.left - (before.left - 100))).toBeLessThan(2);
  expect(Math.abs(after.top - (before.top - 60))).toBeLessThan(2);
});

test('+ and - zoom, 0 resets, and it never goes below 100%', async ({ page, prism }) => {
  await page.goto(IFRAME);
  await capture(page, prism);
  await view(page, prism);
  const zoom = async () => (await look(page, prism)).zoom;

  await page.keyboard.press('+');
  expect(await zoom()).toBe('125%');
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  expect(await zoom()).toBe('100%');
  await page.keyboard.press('+');
  await page.keyboard.press('+');
  await page.keyboard.press('0');
  expect(await zoom()).toBe('100%');
});

test('a pinch zooms towards the pointer, and the browser does not zoom the page', async ({ page, prism }) => {
  await page.goto(IFRAME);
  await page.evaluate(() => {
    (window as any).wheels = [];
    addEventListener('wheel', (e) => (window as any).wheels.push(e.defaultPrevented));
  });
  await capture(page, prism);
  await view(page, prism);
  await page.mouse.click(640, 400); // zoomed, so there is room to scroll both ways
  const at = { x: 500, y: 300 };
  const before = await look(page, prism);

  // Chrome sends a pinch as wheel events with ctrlKey.
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down('Control');
  // The test browser halves wheel distances on a 2× screen: the page gets -4 each time.
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -8);
  await expect.poll(async () => (await look(page, prism)).zoom).toBe('296%'); // 200% × 1.04, ten times
  const after = await look(page, prism);
  const now = { x: after.left + ((at.x - before.left) / before.width) * after.width, y: after.top + ((at.y - before.top) / before.height) * after.height };
  expect(Math.abs(now.x - at.x)).toBeLessThan(5); // each step may round by part of a pixel
  expect(Math.abs(now.y - at.y)).toBeLessThan(5);

  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await look(page, prism)).zoom).toBe('100%');
  await page.keyboard.up('Control');
  const wheels = await page.evaluate(() => (window as any).wheels as boolean[]);
  expect(wheels.length).toBeGreaterThan(0);
  expect(wheels).not.toContain(false);
});
