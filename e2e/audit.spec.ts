// UX audit: screenshots of every surface in light and dark. Opt-in, not part of the suite:
//   OUT=/some/folder pnpm exec playwright test e2e/audit.spec.ts
import { PARENT, test } from './fixtures';
const OUT = process.env.OUT;
test.skip(!OUT, 'set OUT to a folder to run the UX audit');
for (const scheme of ['light', 'dark'] as const) {
  test(`audit ${scheme}`, async ({ page, prism, context }) => {
    await page.emulateMedia({ colorScheme: scheme });
    // Overlay: area drag in progress, then element mode
    await page.goto(`${PARENT}/redact.html`);
    await page.waitForTimeout(200);
    await prism.open(page);
    await page.mouse.move(300, 150);
    await page.mouse.down();
    await page.mouse.move(700, 420, { steps: 5 });
    await page.screenshot({ path: `${OUT}/${scheme}-overlay-drag.png` });
    await page.mouse.up();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/${scheme}-thumbnail.png`, clip: { x: 980, y: 540, width: 300, height: 260 } });
    await page.keyboard.press('Escape');
    await prism.open(page);
    await page.keyboard.press(' ');
    await page.mouse.move(420, 260);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/${scheme}-overlay-element.png` });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    for (const u of ['long.html', 'iframe.html']) {
      await page.goto(`${PARENT}/${u}`);
      await page.waitForTimeout(150);
      await prism.open(page);
      const t = Date.now();
      await page.keyboard.press('Enter');
      await prism.waitForLog('clipboard', t);
      await page.waitForTimeout(550);
    }
    const id = (await prism.sw.evaluate(() => (globalThis as any).__prismTest.latestCapture())).id;
    const ext = `chrome-extension://${new URL(prism.sw.url()).host}`;
    const p = await context.newPage();
    await p.emulateMedia({ colorScheme: scheme });
    await p.setViewportSize({ width: 1440, height: 860 });
    await p.goto(`${ext}/library.html`);
    await p.waitForTimeout(1200);
    await p.keyboard.press('j');
    await p.screenshot({ path: `${OUT}/${scheme}-library.png` });
    await p.keyboard.press(' ');
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${OUT}/${scheme}-preview.png` });
    await p.keyboard.press('Escape');
    await p.goto(`${ext}/editor.html#${id}`);
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}/${scheme}-editor.png`, fullPage: true });
    await p.setViewportSize({ width: 288, height: 420 });
    await p.goto(`${ext}/popup.html`);
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${OUT}/${scheme}-popup.png` });
  });
}
