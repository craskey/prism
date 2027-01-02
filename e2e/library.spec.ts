// v0.1 Library (SPEC §5.6, §11): grid, OCR search, sites, Trash, keyboard.

import { PARENT, expect, test } from './fixtures';
import type { Page } from '@playwright/test';

const IFRAME = `${PARENT}/iframe.html`;
const LONG = `${PARENT}/long.html`;

async function capture(page: Page, prism: any, url: string) {
  await page.goto(url);
  await page.waitForTimeout(150);
  await prism.open(page);
  const t = Date.now();
  await page.keyboard.press('Enter');
  await prism.waitForLog('clipboard', t);
}

// OCR runs in the background after each capture; wait until every capture has been read.
async function waitForOcr(prism: any, timeout = 60_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const unread = await prism.sw.evaluate(async () => {
      const db: IDBDatabase = await new Promise((r) => {
        const q = indexedDB.open('prism');
        q.onsuccess = () => r(q.result);
      });
      const all: any[] = await new Promise((r) => {
        const q = db.transaction('captures').objectStore('captures').getAll();
        q.onsuccess = () => r(q.result);
      });
      return all.filter((c) => !c.ocrLines).length;
    });
    if (unread === 0) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('OCR did not finish');
}

async function openLibrary(prism: any, context: any): Promise<Page> {
  const lib: Page = await context.newPage();
  await lib.goto(`chrome-extension://${new URL(prism.sw.url()).host}/library.html`);
  return lib;
}

const cards = (lib: Page) => lib.getByRole('option');

test('shows captures newest first with title and site', async ({ page, prism, context }) => {
  await capture(page, prism, LONG);
  await capture(page, prism, IFRAME);
  const lib = await openLibrary(prism, context);
  await expect(cards(lib)).toHaveCount(2);
  await expect(cards(lib).first()).toHaveAccessibleName('Parent page (localhost:5174)');
  await expect(lib.getByRole('button', { name: /localhost:5174/ })).toContainText('2');
});

test('finds a capture by text that only appears inside the image (OCR)', async ({ page, prism, context }) => {
  await capture(page, prism, IFRAME);
  await capture(page, prism, LONG);
  await waitForOcr(prism);
  const lib = await openLibrary(prism, context);
  await expect(cards(lib)).toHaveCount(2);
  // "hover" is on the iframe page's screen, not in either title or URL.
  await lib.keyboard.press('/');
  await lib.keyboard.type('hover');
  await expect(cards(lib)).toHaveCount(1);
  await expect(cards(lib).first()).toHaveAccessibleName('Parent page (localhost:5174)');
  await lib.getByRole('searchbox').fill('qwertyzz');
  await expect(lib.getByText('Nothing matches “qwertyzz”.')).toBeVisible();
});

test('trash and restore from the keyboard', async ({ page, prism, context }) => {
  await capture(page, prism, IFRAME);
  const lib = await openLibrary(prism, context);
  await expect(cards(lib)).toHaveCount(1);
  await lib.keyboard.press('j');
  await lib.keyboard.press('Backspace');
  await expect(lib.getByText('No captures yet.')).toBeVisible();
  await lib.getByRole('button', { name: /Trash/ }).click();
  await expect(cards(lib)).toHaveCount(1);
  await lib.keyboard.press('j');
  await lib.keyboard.press('r');
  await expect(lib.getByText('Trash is empty.')).toBeVisible();
  await lib.getByRole('button', { name: /All sites/ }).click();
  await expect(cards(lib)).toHaveCount(1);
});

test('delete forever needs a second press', async ({ page, prism, context }) => {
  await capture(page, prism, IFRAME);
  const lib = await openLibrary(prism, context);
  await expect(cards(lib)).toHaveCount(1);
  await lib.keyboard.press('j');
  await lib.keyboard.press('Backspace');
  await expect(lib.getByText('No captures yet.')).toBeVisible();
  await lib.getByRole('button', { name: /Trash/ }).click();
  await expect(cards(lib)).toHaveCount(1);
  await lib.keyboard.press('j');
  await lib.keyboard.press('Backspace');
  await expect(lib.getByText('Press again to delete forever.')).toBeVisible();
  await expect(cards(lib)).toHaveCount(1);
  await lib.keyboard.press('Backspace');
  await expect(lib.getByText('Trash is empty.')).toBeVisible();
});

test('space previews, escape closes', async ({ page, prism, context }) => {
  await capture(page, prism, IFRAME);
  const lib = await openLibrary(prism, context);
  await expect(cards(lib)).toHaveCount(1);
  await lib.keyboard.press('j');
  await lib.keyboard.press(' ');
  await expect(lib.getByRole('dialog', { name: 'Preview' })).toBeVisible();
  await lib.keyboard.press('Escape');
  await expect(lib.getByRole('dialog')).toHaveCount(0);
});

test('the star shows on hover and turns on and off, without opening the picture', async ({ page, prism, context }) => {
  await capture(page, prism, IFRAME);
  const lib = await openLibrary(prism, context);
  const star = cards(lib).first().getByRole('button', { name: 'Favourite' });
  const tabs = context.pages().length;
  await lib.mouse.move(5, 5);
  await expect(star).toHaveCSS('opacity', '0');

  await cards(lib).first().hover();
  await expect(star).toHaveCSS('opacity', '1');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await lib.mouse.move(5, 5);
  await expect(star).toHaveCSS('opacity', '1'); // a favourite keeps its star on show

  await star.dblclick(); // off and on again
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  await lib.waitForTimeout(300);
  await expect(lib.getByRole('dialog')).toHaveCount(0);
  expect(context.pages().length).toBe(tabs);
});

test('favourites are saved, listed on their own, and keep their star through Trash', async ({ page, prism, context }) => {
  await capture(page, prism, LONG);
  await capture(page, prism, IFRAME);
  const lib = await openLibrary(prism, context);
  const favourites = lib.getByRole('button', { name: /^Favourites/ });
  await favourites.click();
  await expect(lib.getByText('No favourites here.')).toBeVisible();

  await lib.getByRole('button', { name: /^All sites/ }).click();
  const starred = lib.getByRole('option', { name: 'Parent page (localhost:5174)' });
  await starred.hover();
  await starred.getByRole('button', { name: 'Favourite' }).click();
  await expect(favourites).toContainText('1');
  await lib.reload();
  await favourites.click();
  await expect(cards(lib)).toHaveCount(1);
  await expect(cards(lib).first()).toHaveAccessibleName('Parent page (localhost:5174)');

  // Trash and back.
  await lib.keyboard.press('j');
  await lib.keyboard.press('Backspace');
  await expect(cards(lib)).toHaveCount(0);
  await lib.getByRole('button', { name: /Trash/ }).click();
  await lib.keyboard.press('j');
  await lib.keyboard.press('r');
  await favourites.click();
  await expect(cards(lib)).toHaveCount(1);

  // F takes the star off: it leaves Favourites, not the Library.
  await lib.keyboard.press('j');
  await lib.keyboard.press('f');
  await expect(cards(lib)).toHaveCount(0);
  await lib.getByRole('button', { name: /^All sites/ }).click();
  await expect(cards(lib)).toHaveCount(2);
});

// A 400×200 "retina" capture (scale 2) made directly in the extension.
async function retinaCapture(prism: any) {
  await prism.sw.evaluate(async () => {
    const c = new OffscreenCanvas(400, 200);
    const x = c.getContext('2d')!;
    x.fillStyle = '#3366ff';
    x.fillRect(0, 0, 400, 200);
    const blob = await c.convertToBlob({ type: 'image/png' });
    await (globalThis as any).__prismTest.store(blob, {
      kind: 'area',
      url: 'http://localhost:5174/retina',
      pageTitle: 'Retina test',
      env: { browser: 'test', os: 'test', viewport: [200, 100], dpr: 2 },
      scale: 2,
    });
  });
}

async function clipboardImageSize(reader: Page) {
  await reader.bringToFront();
  return reader.evaluate(async () => {
    const bmp = await createImageBitmap(await (await navigator.clipboard.read())[0]!.getType('image/png'));
    return [bmp.width, bmp.height];
  });
}

test('retina captures copy at screen size; the setting turns it off', async ({ page, prism, context }) => {
  await page.goto(PARENT);
  await retinaCapture(prism);
  const lib = await openLibrary(prism, context);
  await expect(cards(lib)).toHaveCount(1);
  await lib.keyboard.press('j');
  await lib.keyboard.press('Meta+c');
  await expect(lib.getByRole('status')).toHaveText('Copied. Paste anywhere.');
  expect(await clipboardImageSize(page)).toEqual([200, 100]);

  await lib.bringToFront();
  await lib.getByRole('button', { name: 'Settings' }).click();
  await lib.getByRole('checkbox', { name: /Copy at screen size/ }).uncheck();
  await lib.keyboard.press('Escape');
  await lib.keyboard.press('j');
  await lib.keyboard.press('Meta+c');
  await page.waitForTimeout(300);
  expect(await clipboardImageSize(page)).toEqual([400, 200]);
});

test('pasting an image into the Library adds it, ready to edit', async ({ page, prism, context }) => {
  await page.goto(PARENT);
  const lib = await openLibrary(prism, context);
  await expect(lib.getByText('No captures yet.')).toBeVisible();
  await lib.evaluate(async () => {
    const c = new OffscreenCanvas(120, 80);
    const x = c.getContext('2d')!;
    x.fillStyle = '#ff2a9d';
    x.fillRect(0, 0, 120, 80);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await c.convertToBlob({ type: 'image/png' }) })]);
  });
  await lib.keyboard.press('Meta+v');
  await expect(cards(lib)).toHaveCount(1);
  await expect(cards(lib).first()).toHaveAccessibleName('Pasted image');
  await expect(lib.getByRole('status')).toHaveText('Added. Press E to edit.');
  const editor = context.waitForEvent('page');
  await lib.keyboard.press('e');
  expect((await editor).url()).toContain('/editor.html#');
});

test('captures are named after the first heading they show', async ({ page, prism, context }) => {
  await capture(page, prism, `${PARENT}/redact.html`);
  await capture(page, prism, LONG);
  const lib = await openLibrary(prism, context);
  await expect(cards(lib)).toHaveCount(2);
  // Newest first: the long page's first heading in view, then the settings page's.
  await expect(cards(lib).nth(0)).toHaveAccessibleName('Section 1');
  await expect(cards(lib).nth(1)).toHaveAccessibleName('Account settings');
});

test('rename with R; the name sticks and downloads use it', async ({ page, prism, context }) => {
  await capture(page, prism, IFRAME);
  const lib = await openLibrary(prism, context);
  await expect(cards(lib)).toHaveCount(1);
  await lib.keyboard.press('j');
  await lib.keyboard.press('r');
  await lib.getByRole('textbox', { name: 'Name' }).fill('Checkout: button overlaps?');
  await lib.keyboard.press('Enter');
  await expect(cards(lib).first()).toHaveAccessibleName('Checkout: button overlaps?');
  await lib.reload();
  await expect(cards(lib).first()).toHaveAccessibleName('Checkout: button overlaps?');

  // Playwright intercepts downloads and renames them, so check what Prism asks Chrome for.
  await lib.evaluate(() => {
    (globalThis as any).chrome.downloads.download = async (o: unknown) => ((globalThis as any).__download = o, 1);
  });
  await lib.getByRole('button', { name: 'Settings' }).click();
  await lib.getByRole('textbox', { name: 'Subfolder of Downloads' }).fill('Prism/bugs');
  await lib.keyboard.press('Tab');
  await lib.keyboard.press('Escape');
  await lib.locator('body').click({ position: { x: 600, y: 5 } });
  await lib.keyboard.press('j');
  await lib.keyboard.press('Meta+s');
  await expect(lib.getByRole('status')).toContainText('Saved as');
  // ":" and "?" aren't allowed in file names on every OS, so they become spaces.
  expect(await lib.evaluate(() => (globalThis as any).__download)).toMatchObject({
    filename: 'Prism/bugs/Checkout button overlaps.png',
    saveAs: false,
    conflictAction: 'uniquify',
  });
});

test('group by date or site, remembered', async ({ page, prism, context }) => {
  await capture(page, prism, IFRAME);
  await capture(page, prism, LONG);
  // Make the older capture yesterday's.
  await prism.sw.evaluate(async () => {
    const db: IDBDatabase = await new Promise((r) => {
      const q = indexedDB.open('prism');
      q.onsuccess = () => r(q.result);
    });
    const all: any[] = await new Promise((r) => {
      const q = db.transaction('captures').objectStore('captures').getAll();
      q.onsuccess = () => r(q.result);
    });
    const oldest = all.sort((a, b) => a.createdAt - b.createdAt)[0];
    await new Promise((r) => {
      const q = db.transaction('captures', 'readwrite').objectStore('captures').put({ ...oldest, createdAt: oldest.createdAt - 86_400_000 });
      q.onsuccess = r;
    });
  });
  const lib = await openLibrary(prism, context);
  await expect(lib.getByRole('heading', { name: /^Today/ })).toBeVisible();
  await expect(lib.getByRole('heading', { name: /^Yesterday/ })).toBeVisible();

  // View ▾: group by site, then no groups, oldest first; remembered.
  await lib.getByRole('button', { name: 'View', exact: true }).click();
  await lib.getByRole('menuitemradio', { name: 'Site' }).click();
  await expect(lib.getByRole('heading', { name: /^localhost:5174/ })).toBeVisible();
  await expect(lib.getByRole('heading', { name: /^Today/ })).toHaveCount(0);
  const newestFirst = await cards(lib).first().getAttribute('data-id');
  await lib.getByRole('menuitemradio', { name: 'Oldest first' }).click();
  await expect(cards(lib).last()).toHaveAttribute('data-id', newestFirst!);
  await lib.keyboard.press('Escape');
  await expect(lib.getByRole('menu')).toHaveCount(0);
  await lib.reload();
  await expect(lib.getByRole('heading', { name: /^localhost:5174/ })).toBeVisible();
  await expect(cards(lib).last()).toHaveAttribute('data-id', newestFirst!);
  await lib.getByRole('button', { name: 'View', exact: true }).click();
  await expect(lib.getByRole('menuitemradio', { name: 'Site' })).toHaveAttribute('aria-checked', 'true');
  await lib.getByRole('menuitemradio', { name: 'None' }).click();
  await expect(lib.getByRole('heading', { level: 3 })).toHaveCount(0);
  // Inside one site, "by site" isn't offered; that view groups by date.
  await lib.getByRole('menuitemradio', { name: 'Site' }).click();
  await lib.keyboard.press('Escape');
  await lib.getByRole('button', { name: /^localhost:5174/ }).click();
  await expect(lib.getByRole('heading', { name: /^Today/ })).toBeVisible();
  await lib.getByRole('button', { name: 'View', exact: true }).click();
  await expect(lib.getByRole('menuitemradio', { name: 'Site' })).toHaveCount(0);
  await expect(lib.getByRole('menuitemradio', { name: 'Date' })).toHaveAttribute('aria-checked', 'true');
});
