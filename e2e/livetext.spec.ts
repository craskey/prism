// Live Text: copy text out of screenshots (SPEC change log 2026-12-19).

import { PARENT, expect, test } from './fixtures';
import type { Page } from '@playwright/test';

const IFRAME = `${PARENT}/iframe.html`;
type Word = { t: string; x0: number; y0: number; x1: number; y1: number };

async function capture(page: Page, prism: any) {
  await page.goto(IFRAME);
  await page.waitForTimeout(150);
  await prism.open(page);
  const t = Date.now();
  await page.keyboard.press('Enter');
  await prism.waitForLog('clipboard', t);
  return (await prism.sw.evaluate(() => (globalThis as any).__prismTest.latestCapture())) as { id: string; width: number; height: number };
}

// Wait until OCR has stored word boxes for this capture, and return them.
async function ocrLines(prism: any, id: string, timeout = 60_000): Promise<Word[][]> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const lines = await prism.sw.evaluate(async (cid: string) => {
      const db: IDBDatabase = await new Promise((r) => {
        const q = indexedDB.open('prism');
        q.onsuccess = () => r(q.result);
      });
      const c: any = await new Promise((r) => {
        const q = db.transaction('captures').objectStore('captures').get(cid);
        q.onsuccess = () => r(q.result);
      });
      return c?.ocrLines ?? null;
    }, id);
    if (lines) return lines;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('OCR did not finish');
}

const lineWith = (lines: Word[][], word: string) => lines.find((l) => l.some((w) => w.t.toLowerCase().includes(word)))!;

async function readClipboard(reader: Page) {
  await reader.bringToFront();
  return reader.evaluate(() => navigator.clipboard.readText());
}

const ext = (prism: any) => `chrome-extension://${new URL(prism.sw.url()).host}`;

test('editor: drag across words selects them and ⌘C copies just that text', async ({ page, prism, context }) => {
  const cap = await capture(page, prism);
  const editor = await context.newPage();
  await editor.goto(`${ext(prism)}/editor.html#${cap.id}`);
  const lines = await ocrLines(prism, cap.id);
  const line = lineWith(lines, 'parent');
  const [w0, w1] = [line[0]!, line[1]!];
  await editor.getByText('Drag over words in the image').waitFor();

  const box = (await editor.locator('svg[role="img"]').boundingBox())!;
  const s = box.width / cap.width;
  const at = (w: Word) => ({ x: box.x + ((w.x0 + w.x1) / 2) * s, y: box.y + ((w.y0 + w.y1) / 2) * s });
  await editor.mouse.move(at(w0).x, at(w0).y);
  await editor.mouse.down();
  await editor.mouse.move(at(w1).x, at(w1).y, { steps: 5 });
  await editor.mouse.up();
  await editor.keyboard.press('Meta+c');
  await expect(editor.getByRole('status')).toHaveText('Text copied.');

  expect(await readClipboard(page)).toBe(`${w0.t} ${w1.t}`);
});

test('editor: ⇧⌘C copies all the text in the capture', async ({ page, prism, context }) => {
  const cap = await capture(page, prism);
  const editor = await context.newPage();
  await editor.goto(`${ext(prism)}/editor.html#${cap.id}`);
  await editor.getByText('Drag over words in the image').waitFor({ timeout: 60_000 });
  await editor.keyboard.press('Meta+Shift+c');
  await expect(editor.getByRole('status')).toHaveText('All text copied.');
  const text = await readClipboard(page);
  expect(text.toLowerCase()).toContain('hover');
  expect(text.toLowerCase()).toContain('child button');
});

test('library: "Copy text" in the large view copies its text, even right after capture', async ({ page, prism, context }) => {
  await capture(page, prism);
  const lib = await context.newPage();
  await lib.goto(`${ext(prism)}/library.html`);
  const card = lib.getByRole('option').first();
  await card.locator('.thumb').click(); // the large view
  await lib.getByRole('dialog').getByRole('button', { name: /Copy text/ }).click();
  await expect(lib.getByRole('status')).toHaveText('Text copied.', { timeout: 60_000 });
  expect((await readClipboard(page)).toLowerCase()).toContain('hover');
});

test('library preview: select words and copy them', async ({ page, prism, context }) => {
  const cap = await capture(page, prism);
  const lines = await ocrLines(prism, cap.id);
  const line = lineWith(lines, 'hover');
  const lib = await context.newPage();
  await lib.goto(`${ext(prism)}/library.html`);
  await expect(lib.getByRole('option')).toHaveCount(1);
  await lib.keyboard.press('j');
  await lib.keyboard.press(' ');
  const svg = lib.getByRole('dialog').locator('svg.pv');
  await svg.waitFor();
  await lib.waitForTimeout(200);
  const box = (await svg.boundingBox())!;
  // The preview keeps the capture's proportions (it once collapsed to a 16 px strip).
  expect(box.width / box.height).toBeCloseTo(cap.width / cap.height, 1);
  const s = box.width / cap.width;
  const at = (w: Word) => ({ x: box.x + ((w.x0 + w.x1) / 2) * s, y: box.y + ((w.y0 + w.y1) / 2) * s });
  const [a, b] = [line[0]!, line[2]!];
  await lib.mouse.move(at(a).x, at(a).y);
  await lib.mouse.down();
  await lib.mouse.move(at(b).x, at(b).y, { steps: 5 });
  await lib.mouse.up();
  await lib.keyboard.press('Meta+c');
  await expect(lib.getByRole('status')).toHaveText('Text copied.');
  expect(await readClipboard(page)).toBe(line.slice(0, 3).map((w) => w.t).join(' '));
});
