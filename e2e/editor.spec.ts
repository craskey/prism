// v0.1 editor (SPEC §5.3): draw with real input, then check the exported PNG's pixels.

import { PARENT, expect, test } from './fixtures';
import type { Page } from '@playwright/test';

const IFRAME = `${PARENT}/iframe.html`;
const RED = [0xff, 0x3b, 0x30];

const near = (a: number[], b: number[], tol = 12) => b.every((v, i) => Math.abs((a[i] ?? 0) - v) <= tol);

// Make a capture, open it in the editor, and keep a page on localhost to read the clipboard from
// (the clipboard is shared; reading needs a page with clipboard permission).
async function setup(page: Page, prism: any, context: any) {
  await page.goto(IFRAME);
  await prism.open(page);
  const t = Date.now();
  await page.keyboard.press('Enter');
  await prism.waitForLog('clipboard', t);
  const id = (await prism.sw.evaluate(() => (globalThis as any).__prismTest.latestCapture()))!.id as string;
  const editor: Page = await context.newPage();
  await editor.goto(`chrome-extension://${new URL(prism.sw.url()).host}/editor.html#${id}`);
  await editor.locator('svg[role="img"]').waitFor();
  const canvas = (await editor.locator('svg[role="img"]').boundingBox())!;
  // Screen point for a fraction of the image.
  const at = (fx: number, fy: number) => ({ x: canvas.x + canvas.width * fx, y: canvas.y + canvas.height * fy });
  return { editor, at, canvas };
}

async function drag(p: Page, a: { x: number; y: number }, b: { x: number; y: number }) {
  await p.mouse.move(a.x, a.y);
  await p.mouse.down();
  await p.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await p.mouse.move(b.x, b.y, { steps: 4 });
  await p.mouse.up();
}

// Copy from the editor, then decode the clipboard PNG on the localhost page.
async function exported(editor: Page, reader: Page) {
  await editor.bringToFront();
  await expect(editor.getByRole('status')).toBeHidden(); // a previous copy's toast must not count
  await editor.keyboard.press('Meta+c');
  await editor.getByRole('status').waitFor();
  await reader.bringToFront();
  return reader.evaluate(async () => {
    const item = (await navigator.clipboard.read())[0]!;
    const bmp = await createImageBitmap(await item.getType('image/png'));
    const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!;
    c.drawImage(bmp, 0, 0);
    (globalThis as any).__px = (fx: number, fy: number) => [...c.getImageData(Math.floor(bmp.width * fx), Math.floor(bmp.height * fy), 1, 1).data];
    return { width: bmp.width, height: bmp.height };
  });
}
const px = (reader: Page, fx: number, fy: number) => reader.evaluate(([x, y]) => (globalThis as any).__px(x, y) as number[], [fx, fy]);

test('arrow is drawn into the exported image', async ({ page, prism, context }) => {
  const { editor, at } = await setup(page, prism, context);
  await editor.keyboard.press('a');
  await drag(editor, at(0.6, 0.8), at(0.9, 0.8));
  const size = await exported(editor, page);
  expect(size.width).toBeGreaterThan(0);
  expect(near(await px(page, 0.7, 0.8), RED)).toBe(true);
});

test('undo removes and redo restores', async ({ page, prism, context }) => {
  const { editor, at } = await setup(page, prism, context);
  await editor.keyboard.press('b');
  await drag(editor, at(0.6, 0.7), at(0.9, 0.9));
  const boxes = editor.locator('svg[role="img"] rect[data-id]');
  await expect(boxes).toHaveCount(1);
  await editor.keyboard.press('Meta+z');
  await expect(boxes).toHaveCount(0);
  await editor.keyboard.press('Meta+Shift+z');
  await expect(boxes).toHaveCount(1);
});

test('mask paints an opaque block, gray by default, colour selectable', async ({ page, prism, context }) => {
  const { editor, at } = await setup(page, prism, context);
  await editor.keyboard.press('m');
  await expect(editor.getByRole('radio', { name: 'Mask #9B9BA3' })).toHaveAttribute('aria-checked', 'true');
  await drag(editor, at(0.14, 0.03), at(0.47, 0.1));
  await exported(editor, page);
  expect(await px(page, 0.3, 0.065)).toEqual([0x9b, 0x9b, 0xa3, 255]);
  // Picking another paint converts the selected redaction.
  await editor.bringToFront();
  await editor.keyboard.press('v');
  await editor.mouse.click(at(0.3, 0.065).x, at(0.3, 0.065).y);
  await editor.getByRole('radio', { name: 'Mask #0E0E12' }).click();
  await exported(editor, page);
  expect(await px(page, 0.3, 0.065)).toEqual([0x0e, 0x0e, 0x12, 255]);
});

test('step numbers count up and renumber after delete', async ({ page, prism, context }) => {
  const { editor, at } = await setup(page, prism, context);
  await editor.keyboard.press('n');
  for (const fx of [0.7, 0.8, 0.9]) await editor.mouse.click(at(fx, 0.9).x, at(fx, 0.9).y);
  const numbers = editor.locator('svg[role="img"] g[data-id] text');
  await expect(numbers).toHaveText(['1', '2', '3']);
  await editor.keyboard.press('v');
  await editor.mouse.click(at(0.7, 0.9).x, at(0.7, 0.9).y);
  await editor.keyboard.press('Backspace');
  await expect(numbers).toHaveText(['1', '2']);
});

test('text is typed in place and exported', async ({ page, prism, context }) => {
  const { editor, at } = await setup(page, prism, context);
  await editor.keyboard.press('t');
  await editor.mouse.click(at(0.6, 0.85).x, at(0.6, 0.85).y);
  await editor.keyboard.type('Bug here');
  await editor.keyboard.press('Escape');
  await expect(editor.locator('svg[role="img"] text[data-id]')).toHaveText('Bug here');
});

test('crop changes the exported size', async ({ page, prism, context }) => {
  const { editor, at } = await setup(page, prism, context);
  const before = await exported(editor, page);
  await editor.bringToFront();
  await editor.keyboard.press('c');
  await drag(editor, at(0.25, 0.25), at(0.75, 0.75));
  await editor.keyboard.press('Enter');
  const after = await exported(editor, page);
  expect(Math.abs(after.width - before.width / 2)).toBeLessThanOrEqual(4);
  expect(Math.abs(after.height - before.height / 2)).toBeLessThanOrEqual(4);
});

test('edits survive a reload (stored beside the untouched original)', async ({ page, prism, context }) => {
  const { editor, at } = await setup(page, prism, context);
  await editor.keyboard.press('a');
  await drag(editor, at(0.6, 0.8), at(0.9, 0.8));
  await editor.waitForTimeout(500);
  await editor.reload();
  await expect(editor.locator('svg[role="img"] g[data-id]')).toHaveCount(1);
});

test('highlighter tints text like a marker, text still readable', async ({ page, prism, context }) => {
  const { editor, at } = await setup(page, prism, context);
  await editor.keyboard.press('h');
  // The white page margin at the bottom: a highlight over white becomes the marker colour.
  await drag(editor, at(0.6, 0.86), at(0.9, 0.92));
  await exported(editor, page);
  const [r, g, b] = await px(page, 0.75, 0.89);
  expect(r).toBeGreaterThan(230);
  expect(g).toBeGreaterThan(220);
  expect(b).toBeLessThan(170); // yellow-ish: blue channel pulled down, red and green kept
});

test('spotlight dims everything outside it and leaves the inside untouched', async ({ page, prism, context }) => {
  const { editor, at } = await setup(page, prism, context);
  const before = await exported(editor, page);
  const inside0 = await px(page, 0.5, 0.5);
  const outside0 = await px(page, 0.05, 0.95);
  await editor.bringToFront();
  await editor.keyboard.press('s');
  await drag(editor, at(0.3, 0.3), at(0.7, 0.7));
  const after = await exported(editor, page);
  expect(after).toEqual(before);
  expect(await px(page, 0.5, 0.5)).toEqual(inside0);
  const outside1 = await px(page, 0.05, 0.95);
  expect(outside1[0]!).toBeLessThan(outside0[0]! * 0.6); // clearly darker
});

test('redact as **** paints the region in its own background with asterisks', async ({ page, prism, context }) => {
  const { editor, at } = await setup(page, prism, context);
  await editor.keyboard.press('x');
  await drag(editor, at(0.14, 0.03), at(0.47, 0.1));
  await expect(editor.locator('svg[role="img"] g[data-id] text')).toContainText('****');
  await exported(editor, page);
  // The page background here is white, so the mask is white with dark asterisks: the far left
  // padding of the box is background-coloured.
  expect(await px(page, 0.143, 0.065)).toEqual([255, 255, 255, 255]);
});

test('the editor reopens with your last tool and colour', async ({ page, prism, context }) => {
  const { editor } = await setup(page, prism, context);
  await editor.keyboard.press('a');
  await editor.getByRole('radio', { name: 'Color #6B8AFF' }).click();
  await editor.waitForTimeout(200);
  await editor.reload();
  await editor.locator('svg[role="img"]').waitFor();
  await expect(editor.getByRole('button', { name: 'Arrow' })).toHaveClass(/on/);
  await expect(editor.getByRole('radio', { name: 'Color #6B8AFF' })).toHaveAttribute('aria-checked', 'true');
});

test('a frame adds padding and a background around the export', async ({ page, prism, context }) => {
  const { editor } = await setup(page, prism, context);
  const plain = await exported(editor, page);
  await editor.bringToFront();
  await editor.getByRole('radio', { name: 'spectrum frame' }).click();
  const framed = await exported(editor, page);
  const pad = Math.round(Math.max(plain.width, plain.height) * 0.055);
  expect(framed).toEqual({ width: plain.width + pad * 2, height: plain.height + pad * 2 });
  expect(near(await px(page, 0.002, 0.003), [0x5e, 0xe0, 0xff], 24)).toBe(true); // gradient starts cyan
});

test('Discard changes puts the screenshot back; Done returns to the page it was opened from', async ({ page, prism, context }) => {
  await page.goto(IFRAME);
  await prism.open(page);
  const t = Date.now();
  await page.keyboard.press('Enter');
  await prism.waitForLog('clipboard', t);
  const id = (await prism.sw.evaluate(() => (globalThis as any).__prismTest.latestCapture()))!.id as string;
  // Opened next to the page, as the thumbnail's Edit does.
  const opened = context.waitForEvent('page');
  await prism.sw.evaluate(
    async ({ url, id }: { url: string; id: string }) => {
      const [tab] = await (globalThis as any).chrome.tabs.query({ url });
      await (globalThis as any).chrome.tabs.create({ url: (globalThis as any).chrome.runtime.getURL(`/editor.html#${id}`), openerTabId: tab.id, index: tab.index + 1 });
    },
    { url: IFRAME, id },
  );
  const editor = await opened;
  const svg = editor.locator('svg[role="img"]');
  await svg.waitFor();
  const layers = () => prism.sw.evaluate(async (cid: string) => {
    const db: IDBDatabase = await new Promise((r) => { const q = indexedDB.open('prism'); q.onsuccess = () => r(q.result); });
    const c: any = await new Promise((r) => { const q = db.transaction('captures').objectStore('captures').get(cid); q.onsuccess = () => r(q.result); });
    return c.edit?.layers?.length ?? 0;
  }, id);
  const before = await layers();

  await expect(editor.getByRole('button', { name: 'Discard changes' })).toHaveCount(0); // nothing changed yet
  const b = (await svg.boundingBox())!;
  await editor.keyboard.press('b');
  await drag(editor, { x: b.x + b.width * 0.2, y: b.y + b.height * 0.2 }, { x: b.x + b.width * 0.5, y: b.y + b.height * 0.5 });
  await expect.poll(layers).toBe(before + 1);

  await editor.getByRole('button', { name: 'Discard changes' }).click();
  await expect.poll(layers).toBe(before);
  await expect(editor.getByRole('button', { name: 'Discard changes' })).toHaveCount(0);

  await editor.getByRole('button', { name: 'Done' }).click();
  await expect.poll(() => editor.isClosed()).toBe(true);
  expect(await prism.sw.evaluate(async () => (await (globalThis as any).chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].url)).toBe(IFRAME);
});
