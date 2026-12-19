// Flows (SPEC §7): captures become steps with what happened in between; pass/fail; pill never captured.

import { PARENT, expect, test } from './fixtures';
import type { Page } from '@playwright/test';

declare const chrome: any;
const LOGIN = `${PARENT}/login.html`;

async function capture(page: Page, prism: any) {
  await page.waitForTimeout(200);
  await prism.open(page);
  const t = Date.now();
  await page.keyboard.press('Enter');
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

test('a login flow: steps, captions, a suggested ✗, a marked ✓, and the pill is never in a capture', async ({ page, prism }) => {
  await page.goto(LOGIN);
  await prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    await (globalThis as any).__prismTest.startFlow(tab);
  }, LOGIN);
  await expect(page.locator('prism-flow-pill')).toHaveCount(1);

  // Step 1: the sign-in page. The pill sits bottom-left; the capture must show the page there.
  let clip = await capture(page, prism);
  expect(clip.detail).toContain('step 1');
  const img = await prism.latest();
  const scale = img.width / 1280;
  expect(await img.pixel(Math.round(40 * scale), Math.round(780 * scale))).toEqual([255, 255, 255, 255]);

  // Step 2: wrong password → error shown.
  await page.locator('#email').fill('jane@acme.com');
  await page.locator('#password').fill('hunter2');
  await page.locator('#go').click();
  await expect(page.getByRole('alert')).toBeVisible();
  clip = await capture(page, prism);
  expect(clip.detail).toContain('step 2');

  // Step 3: right password → dashboard (a real page load; the flow follows).
  await page.locator('#password').fill('correct horse');
  await page.locator('#go').click();
  await page.waitForURL('**/dashboard.html');
  await expect(page.locator('prism-flow-pill')).toHaveCount(1);
  clip = await capture(page, prism);
  expect(clip.detail).toContain('step 3');
  await page.waitForTimeout(300);
  await page.keyboard.press('1'); // mark the last step passed from the thumbnail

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
  expect(s2.suggested).toBe('fail');
  expect(s2.hint).toBe('Wrong password. Try again.');
  expect(s3.actions.some((a: any) => a.kind === 'nav' && a.url.endsWith('/dashboard.html'))).toBe(true);
  expect(s3.outcome).toBe('pass');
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
