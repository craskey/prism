// Privacy (SPEC §12): passwords masked before the snapshot, secrets blurred automatically
// (original kept), personal details suggested, and nothing blurred leaks through Live Text.

import { PARENT, expect, test } from './fixtures';
import type { Page } from '@playwright/test';

const REDACT = `${PARENT}/redact.html`;
// Code passed to sw.evaluate runs inside the extension, where `chrome` exists.
declare const chrome: any;
const ext = (prism: any) => `chrome-extension://${new URL(prism.sw.url()).host}`;

async function captureVisible(page: Page, prism: any) {
  await page.goto(REDACT);
  await page.waitForTimeout(150);
  await prism.open(page);
  await page.waitForTimeout(100);
  const t = Date.now();
  await page.keyboard.press('Enter');
  return prism.waitForLog('clipboard', t);
}

async function latestRecord(prism: any) {
  return prism.sw.evaluate(async () => {
    const c = await (globalThis as any).__prismTest.latestCapture();
    const bytes = new Uint8Array(await c.blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { id: c.id, width: c.width, sensitive: c.sensitive ?? [], layers: c.edit?.layers?.length ?? 0, original: btoa(bin) };
  });
}

// Mean absolute pixel difference between the clipboard image and the saved original inside a box.
async function diffIn(reader: Page, originalB64: string, box: { x: number; y: number; width: number; height: number }) {
  await reader.bringToFront();
  return reader.evaluate(
    async ([b64, r]) => {
      const decode = async (blob: Blob) => {
        const bmp = await createImageBitmap(blob);
        const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!;
        c.drawImage(bmp, 0, 0);
        return c.getImageData(Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)).data;
      };
      const copied = await decode(await (await navigator.clipboard.read())[0]!.getType('image/png'));
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const original = await decode(new Blob([bytes], { type: 'image/png' }));
      let sum = 0;
      for (let i = 0; i < copied.length; i++) sum += Math.abs(copied[i]! - original[i]!);
      return sum / copied.length;
    },
    [originalB64, box] as const,
  );
}

test('secrets are blurred in the copy, the original is kept, personal details are only found', async ({ page, prism }) => {
  const clip = await captureVisible(page, prism);
  expect(clip.ok, clip.detail).toBe(true);
  expect(clip.detail).toContain('hidden');

  const rec = await latestRecord(prism);
  const kinds = rec.sensitive.map((s: any) => s.kind).sort();
  expect(kinds).toEqual(['card', 'email', 'phone', 'secret', 'secret']); // key + shown password
  expect(rec.layers).toBe(3); // key, card, password: removable blur layers

  const scale = rec.width / 1280;
  const box = async (sel: string) => {
    const b = (await page.locator(sel).boundingBox())!;
    return { x: b.x * scale, y: b.y * scale, width: b.width * scale, height: b.height * scale };
  };
  expect(await diffIn(page, rec.original, await box('#key'))).toBeGreaterThan(5); // blurred in the copy
  expect(await diffIn(page, rec.original, await box('#card'))).toBeGreaterThan(5);
  // The field's whole text area is covered, starting at its very first character.
  const pw = await page.evaluate(() => {
    const el = document.getElementById('pw')!;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    const x = r.x + parseFloat(st.borderLeftWidth) + parseFloat(st.paddingLeft);
    return { x, y: r.y + r.height / 2 };
  });
  const firstChar = rec.sensitive.find((x: any) => x.kind === 'secret' && x.box.y < pw.y * scale && x.box.y + x.box.height > pw.y * scale);
  expect(firstChar.box.x).toBeLessThanOrEqual(pw.x * scale);
  expect(await diffIn(page, rec.original, await box('#email'))).toBe(0); // only suggested
  expect(await diffIn(page, rec.original, await box('#plain'))).toBe(0);
});

test('a shown password is masked in the snapshot and restored on the page afterwards', async ({ page, prism }) => {
  await captureVisible(page, prism);
  const rec = await latestRecord(prism);
  // Read the ORIGINAL (unblurred) capture's text: the password must not be in it.
  const r = (await prism.sw.evaluate(async (id: string) => {
    const off = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    if (!off.length) await chrome.offscreen.createDocument({ url: '/offscreen.html', reasons: ['WORKERS'], justification: 'test' });
    return chrome.runtime.sendMessage({ to: 'offscreen', type: 'ocr-now', id });
  }, rec.id)) as { text: string };
  expect(r.text.toLowerCase()).toContain('account settings');
  expect(r.text).not.toContain('hunter2');
  // And the page is left exactly as it was.
  const pw = await page.evaluate(() => {
    const el = document.getElementById('pw') as HTMLInputElement;
    return { masked: el.hasAttribute('data-prism-masked'), security: el.style.getPropertyValue('-webkit-text-security') };
  });
  expect(pw).toEqual({ masked: false, security: '' });
});

test('editor: suggestions can be blurred, and copying with a visible secret asks first', async ({ page, prism, context }) => {
  await captureVisible(page, prism);
  const rec = await latestRecord(prism);
  const ed = await context.newPage();
  await ed.goto(`${ext(prism)}/editor.html#${rec.id}`);
  await expect(ed.getByText('✓ 3 hidden')).toBeVisible();
  await expect(ed.getByText('1 email · 1 phone number found')).toBeVisible();
  await ed.getByRole('button', { name: 'Hide all 2' }).click();
  await expect(ed.getByText('✓ 5 hidden')).toBeVisible();

  // "Hide all" is one undo step.
  await ed.keyboard.press('Meta+z');
  await expect(ed.getByText('1 email · 1 phone number found')).toBeVisible();

  // Remove the automatic blur over the API key → copying now asks first.
  await ed.keyboard.press('v');
  const svg = ed.locator('svg[role="img"]');
  const sbox = (await svg.boundingBox())!;
  const keyBox = (await page.locator('#key').boundingBox())!;
  const s = sbox.width / 1280;
  await ed.mouse.click(sbox.x + (keyBox.x + keyBox.width / 2) * s, sbox.y + (keyBox.y + keyBox.height / 2) * s);
  await ed.keyboard.press('Backspace');
  await ed.keyboard.press('Meta+c');
  await expect(ed.getByRole('alertdialog')).toContainText('This capture shows 1 secret.');
  await ed.getByRole('alertdialog').getByRole('button', { name: 'Hide it' }).click();
  await expect(ed.getByRole('alertdialog')).toHaveCount(0);
  await expect(ed.getByRole('status')).toHaveText('Copied. Paste anywhere.');
});

test('Live Text never copies text that sits under a blur', async ({ page, prism, context }) => {
  await captureVisible(page, prism);
  const lib = await context.newPage();
  await lib.goto(`${ext(prism)}/library.html`);
  const card = lib.getByRole('option').first();
  await card.locator('.thumb').click(); // the large view
  await lib.getByRole('dialog').getByRole('button', { name: /Copy text/ }).click();
  await expect(lib.getByRole('status')).toHaveText('Text copied.', { timeout: 60_000 });
  await page.bringToFront();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text.toLowerCase()).toContain('quick brown fox');
  expect(text).not.toMatch(/sk-ant|4242/);
});
