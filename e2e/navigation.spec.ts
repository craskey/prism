// Navigation: one tab per Prism page. The Library is one tab (switched to, or opened in place from
// another Prism page); a capture already open is switched to, not duplicated; toggles never open tabs
// when turning something off.

import { PARENT, expect, test } from './fixtures';
import type { BrowserContext, Page } from '@playwright/test';

declare const chrome: any;

const ext = (prism: any) => `chrome-extension://${new URL(prism.sw.url()).host}`;
const prismTabs = (context: BrowserContext, prism: any, page: string) => context.pages().filter((p) => p.url().startsWith(`${ext(prism)}/${page}`));

async function capture(page: Page, prism: any) {
  await page.goto(`${PARENT}/long.html`);
  await page.waitForTimeout(150);
  await prism.open(page);
  const t = Date.now();
  await page.keyboard.press('Enter');
  await prism.waitForLog('clipboard', t);
}

test('the Library is one tab: opening it again switches to it', async ({ page, prism, context }) => {
  await capture(page, prism);
  // L on the thumbnail, twice (from a web page).
  for (let i = 0; i < 2; i++) {
    await prism.open(page);
    const t = Date.now();
    await page.keyboard.press('Enter');
    await prism.waitForLog('clipboard', t);
    await page.waitForTimeout(300);
    await page.keyboard.press('l');
    await expect.poll(() => prismTabs(context, prism, 'library.html').length).toBe(1);
    await page.bringToFront();
  }
  await page.waitForTimeout(500);
  expect(prismTabs(context, prism, 'library.html')).toHaveLength(1);
});

test('from a Prism page, Library opens in that same tab; an open capture is switched to, not duplicated', async ({ page, prism, context }) => {
  await capture(page, prism);
  const id = await prism.sw.evaluate(async () => (await (globalThis as any).__prismTest.latestCapture()).id);

  const editor = await context.newPage();
  await editor.goto(`${ext(prism)}/editor.html#${id}`);
  const pagesBefore = context.pages().length;

  // Library button in the editor: the editor tab becomes the Library (no new tab).
  await editor.getByRole('button', { name: 'Library', exact: true }).click();
  await expect(editor).toHaveURL(/\/library\.html$/);
  expect(context.pages().length).toBe(pagesBefore);

  // Open the capture from the Library twice: one editor tab.
  await editor.keyboard.press('j');
  await editor.keyboard.press('e');
  await expect.poll(() => prismTabs(context, prism, 'editor.html').length).toBe(1);
  await editor.bringToFront();
  await editor.keyboard.press('e');
  await editor.waitForTimeout(600);
  expect(prismTabs(context, prism, 'editor.html')).toHaveLength(1);
});

test('the editor, flow and video pages have a way back at the top left', async ({ page, prism, context }) => {
  await capture(page, prism);
  const id = await prism.sw.evaluate(async () => (await (globalThis as any).__prismTest.latestCapture()).id);

  // The flow and video don't exist: the way back is there even then.
  for (const path of [`editor.html#${id}`, 'flow-view.html#none', 'video.html#none']) {
    const tab = await context.newPage();
    await tab.goto(`${ext(prism)}/${path}`);
    const back = tab.getByRole('button', { name: 'Library', exact: true });
    const box = (await back.boundingBox())!;
    expect(box.x).toBeLessThan(40);
    expect(box.y).toBeLessThan(40);
    await back.click();
    await expect(tab).toHaveURL(/\/library\.html$/);
    await tab.close();
  }
});

test('going back right after an edit keeps the edit', async ({ page, prism, context }) => {
  await capture(page, prism);
  const id = await prism.sw.evaluate(async () => (await (globalThis as any).__prismTest.latestCapture()).id);
  const editor = await context.newPage();
  await editor.goto(`${ext(prism)}/editor.html#${id}`);
  await expect(editor.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await editor.waitForTimeout(300); // the image is drawn

  await editor.keyboard.press('b');
  await editor.mouse.move(400, 300);
  await editor.mouse.down();
  await editor.mouse.move(600, 420, { steps: 4 });
  await editor.mouse.up();
  await editor.evaluate(() => document.querySelector<HTMLButtonElement>('header button')!.click()); // at once
  await expect(editor).toHaveURL(/\/library\.html$/);
  const layers = await prism.sw.evaluate(async () => (await (globalThis as any).__prismTest.latestCapture()).edit?.layers.length ?? 0);
  expect(layers).toBe(1);
});

test('Camera / Mic toggles: turning one off opens nothing and keeps the other', async ({ prism, context }) => {
  await prism.sw.evaluate(async () => {
    const { prefs = {} } = await chrome.storage.local.get('prefs');
    await chrome.storage.local.set({ prefs: { ...prefs, recCamera: true, recMic: true } });
  });
  const popup = await context.newPage();
  await popup.goto(`${ext(prism)}/popup.html`);
  const camera = popup.getByRole('button', { name: 'Camera' });
  await expect(camera).toHaveAttribute('aria-pressed', 'true');
  const pagesBefore = context.pages().length;
  await camera.click();
  await expect(camera).toHaveAttribute('aria-pressed', 'false');
  await popup.waitForTimeout(400);
  expect(context.pages().length).toBe(pagesBefore);
  const prefs = await prism.sw.evaluate(async () => (await chrome.storage.local.get('prefs')).prefs);
  expect([prefs.recCamera, prefs.recMic]).toEqual([false, true]);
});
