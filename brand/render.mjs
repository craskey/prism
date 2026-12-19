// Renders the icon SVGs to the PNG sizes the extension and store need.
// Usage: node brand/render.mjs [previewSheet.png]

import { chromium } from 'playwright';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = join(here, '../public/icon');
const store = join(here, 'store'); // listing sizes, not shipped in the extension
const svg = async (name) => `data:image/svg+xml;base64,${(await readFile(join(here, name))).toString('base64')}`;
const master = await svg('icon.svg');
const small = await svg('icon-16.svg');

// 16 px gets the pixel-grid version; everything else the master.
const sizes = [16, 32, 48, 96, 128, 256, 512];

await mkdir(store, { recursive: true });
const browser = await chromium.launch({ channel: 'chromium' });
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const size of sizes) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<body style="margin:0;background:transparent"><img id="i" width="${size}" height="${size}" src="${size === 16 ? small : master}"></body>`,
  );
  await page.locator('#i').evaluate((img) => img.decode());
  await page.locator('#i').screenshot({ path: join(size > 128 ? store : out, `${size}.png`), omitBackground: true });
}

const sheet = process.argv[2];
if (sheet) {
  const row = (bg) =>
    `<div style="display:flex;align-items:end;gap:20px;padding:20px;background:${bg}">${[128, 48, 32, 16]
      .map((s) => `<img width="${s}" height="${s}" src="data:image/png;base64,__${s}__">`)
      .join('')}</div>`;
  let html = `<body style="margin:0;display:flex">${row('#f3f3f5')}${row('#202124')}</body>`;
  for (const s of [128, 48, 32, 16]) html = html.replaceAll(`__${s}__`, (await readFile(join(out, `${s}.png`))).toString('base64'));
  await page.setViewportSize({ width: 720, height: 200 });
  await page.setContent(html);
  await page.screenshot({ path: sheet, fullPage: true });
}
await browser.close();
