// Flows (SPEC §7): one press takes a step (the visible page) with what happened in between; the pill is never captured.

import { PARENT, expect, test } from './fixtures';
import type { Page } from '@playwright/test';

declare const chrome: any;
const LOGIN = `${PARENT}/login.html`;

// What the capture shortcut does while a flow records: a step, straight away.
async function capture(page: Page, prism: any) {
  await page.waitForTimeout(200);
  const t = Date.now();
  await prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    await (globalThis as any).__prismTest.takeStep(tab);
  }, page.url());
  return prism.waitForLog('clipboard', t);
}

const readFlows = (prism: any) =>
  prism.sw.evaluate(async () => {
    const db: IDBDatabase = await new Promise((r) => {
      const q = indexedDB.open('prism', 2);
      q.onsuccess = () => r(q.result);
    });
    return new Promise((r) => {
      const q = db.transaction('flows').objectStore('flows').getAll();
      q.onsuccess = () => r(q.result);
    });
  }) as Promise<any[]>;

test('a login flow: one-press steps, captions, the error on screen noted, undo, and the pill is never in a capture', async ({ page, prism }) => {
  await page.goto(LOGIN);
  await prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    await (globalThis as any).__prismTest.startFlow(tab);
  }, LOGIN);
  await expect(page.locator('prism-flow-pill')).toHaveCount(1);

  // Step 1: the sign-in page. The pill sits bottom-left; the capture must show the page there.
  let clip = await capture(page, prism);
  expect(clip.detail).toBe('flow step 1');
  const img = await prism.latest();
  const scale = img.width / 1280;
  expect(await img.pixel(Math.round(40 * scale), Math.round(780 * scale))).toEqual([255, 255, 255, 255]);

  // Step 2: wrong password → error shown.
  await page.locator('#email').fill('jane@acme.com');
  await page.locator('#password').fill('hunter2');
  await page.locator('#go').click();
  await expect(page.getByRole('alert')).toBeVisible();
  clip = await capture(page, prism);
  expect(clip.detail).toContain('flow step 2');

  // Step 3: right password → dashboard (a real page load; the flow follows).
  await page.locator('#password').fill('correct horse');
  await page.locator('#go').click();
  await page.waitForURL('**/dashboard.html');
  await expect(page.locator('prism-flow-pill')).toHaveCount(1);
  clip = await capture(page, prism);
  expect(clip.detail).toContain('flow step 3');
  // A step too many: undo takes it back (and its capture goes to Trash).
  clip = await capture(page, prism);
  expect(clip.detail).toContain('flow step 4');
  await prism.sw.evaluate(() => (globalThis as any).__prismTest.undoStep());

  await prism.sw.evaluate(() => (globalThis as any).__prismTest.stopFlow());
  await expect(page.locator('prism-flow-pill')).toHaveCount(0);

  const [flow] = await readFlows(prism);
  expect(flow.name).toBe('Sign in');
  expect(flow.steps).toHaveLength(3);
  const [s1, s2, s3] = flow.steps;
  expect(s1.actions.map((a: any) => a.kind)).toEqual(['nav']);
  // Typing is recorded; the password never is, and neither is the email (personal data).
  const typed = s2.actions.filter((a: any) => a.kind === 'type');
  expect(typed.map((a: any) => [a.label, !!a.masked, a.value])).toEqual([
    ['Email', true, undefined],
    ['Password', true, undefined],
  ]);
  expect(s2.actions.some((a: any) => a.kind === 'click' && a.label === 'Log in')).toBe(true);
  expect(s2.hint).toBe('Wrong password. Try again.');
  expect(s2).not.toHaveProperty('outcome');
  expect(s3.actions.some((a: any) => a.kind === 'nav' && a.url.endsWith('/dashboard.html'))).toBe(true);
});

test('stopping a flow with no steps leaves nothing behind', async ({ page, prism }) => {
  await page.goto(LOGIN);
  await prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    await (globalThis as any).__prismTest.startFlow(tab);
  }, LOGIN);
  await expect(page.locator('prism-flow-pill')).toHaveCount(1);
  await prism.sw.evaluate(() => (globalThis as any).__prismTest.stopFlow());
  const flows = await readFlows(prism);
  expect(flows.every((f: any) => f.deletedAt)).toBe(true);
});

test('stopping a flow opens its page: captions, copy steps, tall image, and it lists in the Library', async ({ page, prism, context }) => {
  await page.goto(LOGIN);
  await prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    await (globalThis as any).__prismTest.startFlow(tab);
  }, LOGIN);
  await capture(page, prism);
  await page.locator('#email').fill('jane@acme.com');
  await page.locator('#password').fill('hunter2');
  await page.locator('#go').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await capture(page, prism);

  const flowPage = context.waitForEvent('page');
  await prism.sw.evaluate(() => (globalThis as any).__prismTest.stopFlow());
  const fp = await flowPage;
  expect(fp.url()).toContain('/flow-view.html#');
  await expect(fp.getByRole('button', { name: 'Sign in' })).toBeVisible(); // the name, click to rename
  const steps = fp.locator('li.step');
  await expect(steps).toHaveCount(2);
  await expect(steps.nth(1)).toContainText('Typed into Email (hidden) · Typed into Password (hidden) · Clicked Log in');
  await expect(steps.nth(1)).toContainText('Page showed: “Wrong password. Try again.”');
  await expect(fp.getByRole('button', { name: 'Passed' })).toHaveCount(0);

  // Copy steps → Markdown for an issue.
  await fp.getByRole('button', { name: /Copy steps/ }).click();
  await expect(fp.getByRole('status')).toHaveText('Copied the steps. Paste into an issue or a doc.');
  await page.bringToFront();
  const md = await page.evaluate(() => navigator.clipboard.readText());
  expect(md).toBe('## Sign in\n\n1. Went to **/login.html**\n2. Typed into **Email** (hidden) · Typed into **Password** (hidden) · Clicked **Log in**\n   Page showed: “Wrong password. Try again.”\n');

  // Copy image → one tall picture of the flow.
  await fp.bringToFront();
  await fp.getByRole('button', { name: /Copy image/ }).click();
  await expect(fp.getByRole('status')).toHaveText('Copied the whole flow as one image.');
  await page.bringToFront();
  const size = await page.evaluate(async () => {
    const bmp = await createImageBitmap(await (await navigator.clipboard.read())[0]!.getType('image/png'));
    return [bmp.width, bmp.height];
  });
  expect(size[0]).toBe(1200);
  expect(size[1]).toBeGreaterThan(1000); // two screenshots stacked with captions

  // The Library lists it under Flows.
  const lib = await context.newPage();
  await lib.goto(`chrome-extension://${new URL(prism.sw.url()).host}/library.html`);
  // A flow is one card: under All and Flows, in its site; never under Screenshots.
  const allSites = lib.getByRole('button', { name: /^All sites/ }).locator('.count');
  await expect(allSites).toHaveText('1');
  const card = lib.getByRole('option', { name: 'Flow: Sign in' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('Flow · 2 steps');
  await lib.getByRole('radio', { name: 'Screenshots' }).click();
  await expect(allSites).toHaveText('0'); // rail counts follow the tab
  await expect(lib.getByRole('option')).toHaveCount(0);
  // Site + Flows combine; the summary says what you're looking at, × shows everything.
  await lib.getByRole('radio', { name: 'Flows' }).click();
  await lib.getByRole('button', { name: /^localhost/ }).click();
  await expect(lib.locator('.summary')).toHaveText(/localhost:5174 · Flows · 1/);
  await expect(lib.getByRole('option')).toHaveCount(1);
  await lib.getByRole('button', { name: 'Show everything' }).click();
  await expect(lib.locator('.summary')).toHaveCount(0);
  // Search finds it by the text in any step.
  await lib.getByRole('searchbox').fill('Wrong password');
  await expect(lib.getByRole('option', { name: 'Flow: Sign in' })).toBeVisible();
  // Enter on the card opens the flow: it's already open (from Stop), so Prism switches to it.
  await lib.getByRole('searchbox').press('Enter');
  const flowTabs = () => context.pages().filter((p) => p.url().includes('/flow-view.html#'));
  expect(flowTabs()).toHaveLength(1);
  await lib.keyboard.press('Enter');
  await lib.waitForTimeout(500);
  expect(flowTabs()).toHaveLength(1);
  expect(await flowTabs()[0]!.evaluate(() => document.visibilityState)).toBe('visible');

  // A click on its picture opens the flow's page.
  await lib.getByRole('radio', { name: 'Flows' }).click();
  await fp.close();
  const opened = context.waitForEvent('page');
  await lib.getByRole('option', { name: 'Flow: Sign in' }).locator('.thumb').click();
  expect((await opened).url()).toContain('/flow-view.html#');
});

test('GIF: one frame per step, same size, looping, saved with the flow name', async ({ page, prism, context }) => {
  await page.goto(LOGIN);
  await prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    await (globalThis as any).__prismTest.startFlow(tab);
  }, LOGIN);
  await capture(page, prism);
  await page.locator('#password').fill('correct horse');
  await page.locator('#go').click();
  await page.waitForURL('**/dashboard.html');
  await capture(page, prism);
  const flowPage = context.waitForEvent('page');
  await prism.sw.evaluate(() => (globalThis as any).__prismTest.stopFlow());
  const fp = await flowPage;
  await expect(fp.locator('li.step')).toHaveCount(2);

  // Catch what Prism asks Chrome to download, and decode the GIF it built.
  await fp.evaluate(() => {
    (globalThis as any).chrome.downloads.download = async (o: { url: string; filename: string }) => {
      const bytes = new Uint8Array(await (await fetch(o.url)).arrayBuffer());
      // Chrome's own decoder: frame count and each frame's size.
      const dec = new (globalThis as any).ImageDecoder({ data: bytes, type: 'image/gif' });
      await dec.tracks.ready;
      const count = dec.tracks.selectedTrack.frameCount;
      const sizes = [];
      for (let i = 0; i < count; i++) {
        const { image } = await dec.decode({ frameIndex: i });
        sizes.push([image.displayWidth, image.displayHeight]);
        image.close();
      }
      (globalThis as any).__gif = { filename: o.filename, header: String.fromCharCode(...bytes.slice(0, 6)), count, sizes, loops: dec.tracks.selectedTrack.repetitionCount };
      return 1;
    };
  });
  await fp.getByRole('button', { name: 'GIF' }).click();
  await expect(fp.getByRole('status')).toContainText('Saved “Sign in.gif”');
  const gif = await fp.evaluate(() => (globalThis as any).__gif);
  expect(gif.filename).toBe('Sign in.gif');
  expect(gif.header).toBe('GIF89a');
  expect(gif.count).toBe(2); // one frame per step
  expect(gif.sizes[0][0]).toBe(960);
  expect(gif.sizes[0]).toEqual(gif.sizes[1]); // same size, so nothing jumps
  expect(gif.loops).toBe(Infinity); // loops forever
});
