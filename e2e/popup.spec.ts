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
  await expect(menu.getByText(/Chrome doesn't let extensions capture browser pages/)).toBeVisible();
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
