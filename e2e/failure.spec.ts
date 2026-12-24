// A capture that can't happen says why (SPEC §20, 0.5.2): on the page when Prism can draw there,
// otherwise on the toolbar icon and in the menu.
declare const chrome: any;

import { PARENT, expect, test } from './fixtures';

const ext = (prism: any) => `chrome-extension://${new URL(prism.sw.url()).host}`;

test('the shortcut on a browser page marks the icon and the menu says why', async ({ page, prism, context }) => {
  await page.goto('chrome://version');
  await page.bringToFront();
  // Chrome hides browser-page addresses from extensions, so find the tab as the active one.
  const tabId = await prism.sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await (globalThis as any).__prismTest.openOverlay(tab, Date.now());
    return tab.id;
  });
  expect(await prism.sw.evaluate((id: number) => chrome.action.getBadgeText({ tabId: id }), tabId)).toBe('!');
  const reason = await prism.sw.evaluate(async () => (await chrome.storage.session.get('lastFailure')).lastFailure);
  expect(reason.text).toMatch(/browser pages/);

  // The menu shows it once, then it's cleared (opened as a tab here, so it reads as any tab).
  await prism.sw.evaluate(() => chrome.storage.session.set({ lastFailure: { text: 'Prism couldn’t capture this page. Reload it and try again.', at: Date.now() } }));
  const menu = await context.newPage();
  await menu.goto(`${ext(prism)}/popup.html`);
  await expect(menu.getByRole('alert')).toContainText('Reload it and try again');
  await expect.poll(() => prism.sw.evaluate(async () => (await chrome.storage.session.get('lastFailure')).lastFailure)).toBeUndefined();
});

test('a failure on a website is said on the page', async ({ page, prism }) => {
  await page.goto(`${PARENT}/iframe.html`);
  await prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    await (globalThis as any).__prismTest.captureFailed(tab, new Error('boom'));
  }, `${PARENT}/iframe.html`);
  await expect(page.locator('prism-notice')).toHaveCount(1);
  expect(await page.evaluate(() => document.querySelector('prism-notice') !== null)).toBe(true);
});
