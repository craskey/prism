// v0.1 capture core on the frozen-frame overlay (SPEC §5.1, §5.2, §6, §16).

import { CHILD_ORIGIN, PARENT, expect, test } from './fixtures';
import type { Page } from '@playwright/test';

const LONG = `${PARENT}/long.html`;
const IFRAME = `${PARENT}/iframe.html`;
const VIEWPORT = { width: 1280, height: 800 };
const WHITE = [255, 255, 255];
const HEADER_RGB = [0x1d, 0x1d, 0x27];
const PARENT_BTN_RGB = [0x00, 0xa0, 0xff];
const CHILD_A_RGB = [0xff, 0x2a, 0x9d];

const near = (a: number[], b: number[], tol = 6) => b.every((v, i) => Math.abs((a[i] ?? 0) - v) <= tol);

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, opts: { alt?: boolean } = {}) {
  if (opts.alt) await page.keyboard.down('Alt');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  if (opts.alt) await page.keyboard.up('Alt');
}

test.describe('overlay', () => {
  test('opens on a frozen frame within 150 ms', async ({ page, prism }) => {
    await page.goto(LONG);
    const runs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = Date.now();
      await prism.open(page);
      runs.push((await prism.waitForLog('latency', t - 1)).ms!);
      await page.keyboard.press('Escape');
      // A person doesn't reopen within Chrome's 2-captures-per-second window.
      await page.waitForTimeout(600);
    }
    runs.sort((a, b) => a - b);
    test.info().annotations.push({ type: 'latency', description: `median ${runs[2]} ms · all ${runs.join(', ')}` });
    expect(runs[2]).toBeLessThan(150);
  });
});

test.describe('capture', () => {
  test('visible area: copied as PNG, and Prism is not in the picture', async ({ page, prism }) => {
    await page.goto(IFRAME);
    await prism.open(page);
    const t = Date.now();
    await page.keyboard.press('Enter');
    const clip = await prism.waitForLog('clipboard', t);

    expect(clip.ok, clip.detail).toBe(true);
    expect(await prism.clipboardTypes(page)).toContain('image/png');
    const img = await prism.latest();
    const scale = img.width / VIEWPORT.width;
    expect(img.height).toBe(Math.round(VIEWPORT.height * scale));
    // Where the command bar sits: the page's white, not the bar.
    expect(near(await img.pixel(Math.round(640 * scale), Math.round(30 * scale)), WHITE)).toBe(true);
  });

  test('area drag captures exactly the dragged rectangle', async ({ page, prism }) => {
    await page.goto(IFRAME);
    await prism.open(page);
    const t = Date.now();
    await drag(page, { x: 900, y: 600 }, { x: 1100, y: 700 }, { alt: true });
    const clip = await prism.waitForLog('clipboard', t);
    expect(clip.ok, clip.detail).toBe(true);
    const img = await prism.latest();
    const scale = img.width / 200;
    expect(Math.abs(img.height - 100 * scale)).toBeLessThanOrEqual(1);
  });

  test('area drag snaps to element edges', async ({ page, prism }) => {
    await page.goto(IFRAME);
    const box = (await page.locator('#parent-btn').boundingBox())!;
    await prism.open(page);
    const t = Date.now();
    await drag(page, { x: box.x - 3, y: box.y - 3 }, { x: box.x + box.width + 3, y: box.y + box.height + 3 });
    await prism.waitForLog('clipboard', t);
    const img = await prism.latest();
    const scale = img.width / box.width;
    // Element boxes are fractional (e.g. 40.56 px); the capture rounds to whole pixels.
    expect(Math.abs(img.height - box.height * scale)).toBeLessThanOrEqual(1.5);
    // Snapped exactly: every corner is the button's own color.
    // Sample just inside the corners; the very corner pixel blends with the button's rounded edge.
    for (const [x, y] of [[3, 3], [img.width - 4, img.height - 4]] as const) {
      expect(near(await img.pixel(x, y), PARENT_BTN_RGB)).toBe(true);
    }
  });

  test('click in area mode captures the element under the pointer', async ({ page, prism }) => {
    await page.goto(IFRAME);
    const box = (await page.locator('#parent-btn').boundingBox())!;
    await prism.open(page);
    const t = Date.now();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await prism.waitForLog('clipboard', t);
    const img = await prism.latest();
    expect(Math.abs(img.height - box.height * (img.width / box.width))).toBeLessThanOrEqual(2);
    expect(near(await img.pixel(Math.floor(img.width / 2), Math.floor(img.height / 2)), PARENT_BTN_RGB)).toBe(true);
  });

  test('element mode reaches inside a cross-origin iframe', async ({ page, prism }) => {
    await page.goto(IFRAME);
    const child = page.frames().find((f) => f.url().startsWith(CHILD_ORIGIN))!;
    await child.waitForLoadState();
    // The child is a separate process: wait until it has actually painted before Prism snapshots the tab.
    await child.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.waitForTimeout(100);
    // Ground truth in top-frame pixels. Playwright's boundingBox leaves out the frame's border and
    // padding, so compute it: the frame's content-box origin + the child's own rect.
    const origin = await page.evaluate(() => {
      const f = document.querySelector('iframe')!;
      const r = f.getBoundingClientRect();
      const s = getComputedStyle(f);
      return { x: r.x + f.clientLeft + parseFloat(s.paddingLeft), y: r.y + f.clientTop + parseFloat(s.paddingTop) };
    });
    const inner = await child.evaluate(() => document.querySelector('#child-a')!.getBoundingClientRect().toJSON());
    const box = { x: origin.x + inner.x, y: origin.y + inner.y, width: inner.width, height: inner.height };
    await prism.open(page);
    await page.keyboard.press(' ');
    await page.mouse.move(box.x + box.width / 2 - 4, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(200);
    const t = Date.now();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const clip = await prism.waitForLog('clipboard', t);
    const img = await prism.latest();
    const why = `${clip.detail}; element ${Math.round(box.width)}×${Math.round(box.height)} at ${Math.round(box.x)},${Math.round(box.y)}`;
    expect(Math.abs(img.height - box.height * (img.width / box.width)), why).toBeLessThanOrEqual(2);
    expect(near(await img.pixel(Math.floor(img.width / 2), Math.floor(img.height / 2)), CHILD_A_RGB), why).toBe(true);
  });

  test('full page falls back to method A when tab capture is unavailable', async ({ page, prism }) => {
    await page.goto(LONG);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await prism.open(page);
    const t = Date.now();
    await page.keyboard.press('f');
    const clip = await prism.waitForLog('clipboard', t, 45_000);
    expect(clip.ok, clip.detail).toBe(true);
    const log = await prism.log();
    expect(log.some((e) => e.spike === 'full-page-B' && !e.ok && e.at > t)).toBe(true);
    const a = log.find((e) => e.spike === 'full-page-A' && e.at > t)!;
    test.info().annotations.push({ type: 'full-page-A', description: `${a.ms} ms · ${a.detail}` });

    const img = await prism.latest();
    const scale = img.width / VIEWPORT.width;
    expect(img.height).toBe(Math.round(height * scale));
    expect(near(await img.pixel(20, 10), HEADER_RGB)).toBe(true);
    expect(near(await img.pixel(20, Math.round((VIEWPORT.height + 10) * scale)), HEADER_RGB)).toBe(false);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  test('repeat last area works from the shortcut alone and skips the thumbnail', async ({ page, prism }) => {
    await page.goto(IFRAME);
    await prism.open(page);
    let t = Date.now();
    await drag(page, { x: 900, y: 600 }, { x: 1060, y: 680 }, { alt: true });
    await prism.waitForLog('clipboard', t);
    const first = await prism.latest();

    // The first capture's thumbnail is now in the bottom-right corner of the page.
    t = Date.now();
    await prism.repeat(page);
    const clip = await prism.waitForLog('clipboard', t);
    expect(clip.ok, clip.detail).toBe(true);
    const again = await prism.latest();
    expect([again.width, again.height]).toEqual([first.width, first.height]);

    // And a visible capture now must not contain that thumbnail.
    await prism.open(page);
    t = Date.now();
    await page.keyboard.press('Enter');
    await prism.waitForLog('clipboard', t);
    const img = await prism.latest();
    const scale = img.width / VIEWPORT.width;
    expect(near(await img.pixel(Math.round(1150 * scale), Math.round(740 * scale)), WHITE)).toBe(true);
  });
});

test.describe('scrolling box', () => {
  test('shift-click in element mode captures the whole scrolling box, header once', async ({ page, prism }) => {
    await page.goto(`${PARENT}/scroll.html`);
    const m = await page.evaluate(() => {
      const el = document.getElementById('chat')!;
      el.scrollTop = 120; // the user had scrolled a bit; Prism must put it back
      return { clientWidth: el.clientWidth, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight };
    });
    const row = (await page.locator('.row').nth(4).boundingBox())!;
    await prism.open(page);
    await page.keyboard.press(' ');
    await page.mouse.move(row.x + 40, row.y + 10);
    await page.mouse.move(row.x + 50, row.y + 20);
    await page.waitForTimeout(150);
    const t = Date.now();
    await page.keyboard.down('Shift');
    await page.mouse.click(row.x + 50, row.y + 20);
    await page.keyboard.up('Shift');
    const clip = await prism.waitForLog('clipboard', t, 45_000);
    expect(clip.ok, clip.detail).toBe(true);
    expect(clip.detail).toContain('scroll');

    const img = await prism.latest();
    const scale = img.width / m.clientWidth;
    expect(Math.abs(img.height - m.scrollHeight * scale)).toBeLessThanOrEqual(2);
    // Sticky header at the very top, and not again one screen down.
    expect(near(await img.pixel(10, Math.round(10 * scale)), HEADER_RGB)).toBe(true);
    expect(near(await img.pixel(10, Math.round((m.clientHeight + 8) * scale)), HEADER_RGB)).toBe(false);
    // The last message is in the picture.
    expect(near(await img.pixel(10, img.height - Math.round(10 * scale)), [0x22, 0xc5, 0x5e])).toBe(true);
    // And the box is scrolled back to where the user left it.
    expect(await page.evaluate(() => document.getElementById('chat')!.scrollTop)).toBe(120);
  });
});

test.describe('after capture', () => {
  test('E opens the capture in the editor, L opens the Library, only while the thumbnail is up', async ({ page, prism, context }) => {
    await page.goto(IFRAME);
    await prism.open(page);
    let t = Date.now();
    await page.keyboard.press('Enter');
    await prism.waitForLog('clipboard', t);
    const id = (await prism.sw.evaluate(() => (globalThis as any).__prismTest.latestCapture())).id;
    await page.waitForTimeout(300);

    const editor = context.waitForEvent('page');
    await page.keyboard.press('e');
    expect((await editor).url()).toContain(`/editor.html#${id}`);

    // The thumbnail is gone after E, so L does nothing now...
    await page.bringToFront();
    const pages = context.pages().length;
    await page.keyboard.press('l');
    await page.waitForTimeout(300);
    expect(context.pages().length).toBe(pages);

    // ...but right after the next capture it opens the Library.
    await prism.open(page);
    t = Date.now();
    await page.keyboard.press('Enter');
    await prism.waitForLog('clipboard', t);
    await page.waitForTimeout(300);
    const library = context.waitForEvent('page');
    await page.keyboard.press('l');
    expect((await library).url()).toContain('/library.html');
  });
});

test('colour picker: C copies the colour under the cursor, captures nothing, overlay stays open', async ({ page, prism }) => {
  await page.goto(LONG);
  await page.waitForTimeout(200);
  await prism.open(page);
  await page.mouse.move(40, 40); // the dark sticky header
  await page.mouse.move(42, 42);
  await page.waitForTimeout(150);
  await page.evaluate(() => navigator.clipboard.writeText('before'));
  const t = Date.now();
  await page.keyboard.press('c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/^#[0-9A-F]{6}$/);
  const hex = await page.evaluate(() => navigator.clipboard.readText());
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  expect(near(rgb, HEADER_RGB)).toBe(true);
  // Still picking: no capture happened, and Esc closes the overlay as usual.
  await page.waitForTimeout(400);
  expect((await prism.log()).some((e) => e.spike === 'clipboard' && e.at > t)).toBe(false);
  await page.keyboard.press('Escape');
});
