// Edit text in a screenshot (SPEC §5.3): click words Prism read, type, and the image shows the new
// words at the original's size, weight and colours, with the old words covered.

import { PARENT, expect, test } from './fixtures';
import type { Page } from '@playwright/test';

const PAGE = `${PARENT}/retext.html`;
const near = (a: number[], b: number[], tol = 24) => b.every((v, i) => Math.abs((a[i] ?? 0) - v) <= tol);
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

async function captureAndRead(page: Page, prism: any) {
  await page.goto(PAGE);
  await page.waitForTimeout(150);
  await prism.open(page);
  const t = Date.now();
  await page.keyboard.press('Enter');
  await prism.waitForLog('clipboard', t);
  // Wait until OCR has read the words.
  let cap: any;
  await expect
    .poll(async () => {
      cap = await prism.sw.evaluate(() => (globalThis as any).__prismTest.latestCapture());
      return cap.ocrLines?.length ?? 0;
    }, { timeout: 60_000 })
    .toBeGreaterThan(1);
  return cap;
}

const word = (cap: any, t: string) => cap.ocrLines.flat().find((w: any) => w.t === t);

test('click a word, type, Enter: new words at the same size, weight and colours; the old ones gone', async ({ page, prism, context }) => {
  const cap = await captureAndRead(page, prism);
  const editor = await context.newPage();
  await editor.goto(`chrome-extension://${new URL(prism.sw.url()).host}/editor.html#${cap.id}`);
  const svg = editor.locator('svg[role="img"]');
  await svg.waitFor();
  const box = (await svg.boundingBox())!;
  const at = (w: any) => ({ x: box.x + (((w.x0 + w.x1) / 2) / cap.width) * box.width, y: box.y + (((w.y0 + w.y1) / 2) / cap.height) * box.height });

  // The bold title: "120" → "95".
  const w120 = word(cap, '120');
  expect(w120).toBeTruthy();
  await editor.keyboard.press('w');
  await editor.mouse.click(at(w120).x, at(w120).y);
  const input = editor.getByRole('textbox', { name: 'New text' });
  await expect(input).toHaveValue('120');
  await input.fill('95');
  await input.press('Enter');
  await expect(input).toHaveCount(0);

  // The regular line on the grey panel: "Jane" → "Amir".
  const wJane = word(cap, 'Jane');
  await editor.mouse.click(at(wJane).x, at(wJane).y);
  await expect(input).toHaveValue('Jane');
  await input.fill('Amir');
  await input.press('Enter');

  // Stored as layers, fitted to the originals (page: 32 px bold title, 16 px regular text), in image pixels.
  const s = cap.scale ?? 1;
  await editor.waitForTimeout(500);
  const layers = (await prism.sw.evaluate((id: string) => (globalThis as any).__prismTest.latestCapture().then((c: any) => c.edit?.layers ?? []), cap.id)) as any[];
  const [title, line] = layers.filter((l) => l.type === 'retext');
  expect(title.text).toBe('95');
  expect(title.weight).toBeGreaterThanOrEqual(600);
  expect(title.size).toBeGreaterThan(32 * s * 0.85);
  expect(title.size).toBeLessThan(32 * s * 1.15);
  expect(near(rgb(title.bg), [255, 255, 255])).toBe(true);
  expect(near(rgb(title.color), rgb('#14141A'))).toBe(true);
  expect(line.text).toBe('Amir');
  expect(line.weight).toBe(400);
  expect(line.size).toBeGreaterThan(16 * s * 0.85);
  expect(line.size).toBeLessThan(16 * s * 1.15);
  expect(near(rgb(line.bg), rgb('#F3F4F6'), 8)).toBe(true);
  expect(near(rgb(line.color), rgb('#333333'))).toBe(true);

  // Re-edit with a double-click in Select: the words come back for changing.
  await editor.keyboard.press('v');
  await editor.mouse.dblclick(at(wJane).x, at(wJane).y);
  await expect(input).toHaveValue('Amir');
  await input.press('Escape');

  // The line closes up: "95" is shorter than "120", so "USD" is redrawn right after it at the
  // original spacing, and where "USD" used to end is now plain background.
  expect(title.tail.text).toBe('USD');
  expect(title.tail.x).toBeLessThan(word(cap, 'USD').x0 - 5 * s);
  const usd = word(cap, 'USD');
  const shot = await editor.screenshot({ clip: { x: box.x + ((usd.x1 - 3 * s) / cap.width) * box.width, y: at(usd).y, width: 1, height: 1 } });
  const pixel = await page.evaluate(async (b64: string) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(1, 1).getContext('2d')!;
    c.drawImage(bmp, 0, 0);
    return [...c.getImageData(0, 0, 1, 1).data];
  }, shot.toString('base64'));
  expect(near(pixel, [255, 255, 255], 10)).toBe(true);
});
