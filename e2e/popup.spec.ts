// The toolbar menu: capture options, recent captures, Library.
// Code passed to sw.evaluate runs inside the extension, where `chrome` exists.
declare const chrome: any;

import { PARENT, expect, test } from './fixtures';

const IFRAME = `${PARENT}/iframe.html`;
const ext = (prism: any) => `chrome-extension://${new URL(prism.sw.url()).host}`;

test('the menu lists recent captures and opens the editor and the Library', async ({ page, prism, context }) => {
  await page.goto(IFRAME);
  for (let i = 0; i < 2; i++) {
    await prism.open(page);
    const t = Date.now();
    await page.keyboard.press('Enter');
    await prism.waitForLog('clipboard', t);
    await page.waitForTimeout(600);
  }
  // Opened as a tab here (no toolbar in tests), so "this page" is the menu itself: an extension page.
  const menu = await context.newPage();
  await menu.goto(`${ext(prism)}/popup.html`);
  await expect(menu.getByRole('button', { name: /^Edit / })).toHaveCount(2);
  await expect(menu.getByText("Chrome doesn't let extensions capture this page")).toBeVisible();
  await expect(menu.getByRole('button', { name: /Visible area/ })).toBeDisabled();

  const editor = context.waitForEvent('page');
  await menu.getByRole('button', { name: /^Edit / }).first().click();
  expect((await editor).url()).toContain('/editor.html#');

  const menu2 = await context.newPage();
  await menu2.goto(`${ext(prism)}/popup.html`);
  const library = context.waitForEvent('page');
  await menu2.keyboard.press('l');
  expect((await library).url()).toContain('/library.html');
});

test('with a favourite, the menu can show favourites in the same space, and a click copies one', async ({ page, prism, context }) => {
  await page.goto(IFRAME);
  for (let i = 0; i < 2; i++) {
    await prism.open(page);
    const t = Date.now();
    await page.keyboard.press('Enter');
    await prism.waitForLog('clipboard', t);
    await page.waitForTimeout(600);
  }
  const menu = await context.newPage();
  await menu.goto(`${ext(prism)}/popup.html`);
  await expect(menu.getByRole('button', { name: /^Edit / })).toHaveCount(2);
  await expect(menu.getByRole('switch')).toHaveCount(0);
  const height = () => menu.evaluate(() => document.querySelector('main')!.getBoundingClientRect().height);
  const before = await height();

  const lib = await context.newPage();
  await lib.goto(`${ext(prism)}/library.html`);
  await lib.getByRole('option').first().hover();
  await lib.getByRole('option').first().getByRole('button', { name: 'Favourite' }).click();
  await expect(lib.getByRole('button', { name: /^Favourites/ })).toContainText('1');

  await menu.bringToFront();
  await menu.reload();
  await expect(menu.getByRole('button', { name: /^Edit / })).toHaveCount(2); // opens on Recent
  expect(await height()).toBe(before);
  const toggle = menu.getByRole('switch', { name: 'Favourites' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(menu.getByRole('button', { name: /^Edit / })).toHaveCount(0);
  await toggle.click(); // the same spot goes back
  await expect(menu.getByRole('button', { name: /^Edit / })).toHaveCount(2);
  await toggle.click();
  expect(await height()).toBe(before);

  await page.evaluate(() => navigator.clipboard.writeText('something else')).catch(() => {});
  await menu.bringToFront();
  await menu.getByRole('button', { name: /^Copy / }).click();
  await expect(menu.getByRole('status')).toHaveText('Copied');
  await page.bringToFront();
  expect(await prism.clipboardTypes(page)).toContain('image/png');
});

test('"Visible area" from the menu captures right away, no selection needed', async ({ page, prism }) => {
  await page.goto(IFRAME);
  await page.bringToFront();
  const t = Date.now();
  await prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    await (globalThis as any).__prismTest.openOverlay(tab, Date.now(), 'visible');
  }, IFRAME);
  const clip = await prism.waitForLog('clipboard', t);
  expect(clip.ok, clip.detail).toBe(true);
  expect(clip.detail).toContain('visible');
});
