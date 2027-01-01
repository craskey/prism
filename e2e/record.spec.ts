// Recording (SPEC §8.1): record a tab, pause, stop → video page; trim; save; a frame becomes a
// screenshot; the Library lists it under Videos.

import { PARENT, expect, test } from './fixtures';

declare const chrome: any;
const LONG = `${PARENT}/long.html`;

test('record a tab: pause, stop, trim, save, frame → screenshot, and it lists under Videos', async ({ page, prism, context }) => {
  await page.goto(LONG);
  const t0 = Date.now();
  // Start as the shortcut would; skip the 3-2-1 with Enter.
  const started = prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    return (globalThis as any).__prismTest.startRecording(tab);
  }, LONG);
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  expect(await started).toEqual({ ok: true });
  const log = await prism.waitForLog('record', t0);
  expect(log.ok).toBe(true);

  // Something moves on the page while recording; the badge counts.
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(2300);
  const badge = await prism.sw.evaluate(() => chrome.action.getBadgeText({}));
  expect(badge).toMatch(/^0:0[12]$/);

  await prism.sw.evaluate(() => (globalThis as any).__prismTest.pauseRecording(true));
  expect(await prism.sw.evaluate(() => chrome.action.getBadgeText({}))).toBe('❚❚');
  await page.waitForTimeout(1500); // paused time isn't recorded
  await prism.sw.evaluate(() => (globalThis as any).__prismTest.pauseRecording(false));
  await page.waitForTimeout(1200);

  const opened = context.waitForEvent('page');
  await prism.sw.evaluate(() => (globalThis as any).__prismTest.stopRecording(true));
  const vp = await opened;
  expect(vp.url()).toContain('/video.html#');
  expect(await prism.sw.evaluate(() => chrome.action.getBadgeText({}))).toBe('');

  // The video plays and is about as long as what was recorded (pause excluded).
  const v = vp.locator('video');
  await expect.poll(() => v.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(2);
  const dur = await v.evaluate((el: HTMLVideoElement) => (Number.isFinite(el.duration) ? el.duration : -1));
  expect(dur === -1 || (dur > 2 && dur < 5.5)).toBe(true);
  const name = (await vp.locator('button.name').textContent())!.trim(); // named after the page
  expect(name.toLowerCase()).toContain('long page');

  // Trim: playhead to 1 s, press I.
  await v.evaluate((el: HTMLVideoElement) => (el.currentTime = 1));
  await vp.waitForTimeout(200);
  await vp.keyboard.press('i');
  await expect(vp.getByText(/Keeping 0:01–/)).toBeVisible();

  // Save → a trimmed MP4 (caught at the download).
  await vp.evaluate(() => {
    (globalThis as any).chrome.downloads.download = async (o: { url: string; filename: string }) => {
      const blob = await (await fetch(o.url)).blob();
      const head = new Uint8Array(await blob.slice(4, 8).arrayBuffer());
      (globalThis as any).__saved = { filename: o.filename, type: blob.type, size: blob.size, ftyp: String.fromCharCode(...head) };
      return 1;
    };
  });
  await vp.keyboard.press('Meta+s');
  await expect(vp.getByRole('status')).toContainText(`Saved “${name}.mp4”`, { timeout: 20_000 });
  const saved = await vp.evaluate(() => (globalThis as any).__saved);
  expect(saved.filename).toBe(`${name}.mp4`);
  expect(saved.ftyp).toBe('ftyp'); // a real MP4
  expect(saved.size).toBeGreaterThan(1000);

  // G: the kept part as a GIF.
  await vp.keyboard.press('g');
  await expect(vp.getByRole('status')).toContainText(`Saved “${name}.gif”`, { timeout: 20_000 });
  expect((await vp.evaluate(() => (globalThis as any).__saved)).type).toBe('image/gif');

  // F: the frame on screen becomes a screenshot.
  await vp.keyboard.press('f');
  await expect(vp.getByRole('status')).toContainText('saved as a screenshot');

  // The Library: one video under Videos, the frame under Screenshots.
  const lib = await context.newPage();
  await lib.goto(`chrome-extension://${new URL(prism.sw.url()).host}/library.html`);
  await lib.getByRole('radio', { name: 'Videos' }).click();
  await expect(lib.getByRole('option')).toHaveCount(1);
  await expect(lib.getByRole('option').first()).toContainText(/Video · 0:0\d/);
  await lib.keyboard.press('j');
  await lib.keyboard.press('Meta+c');
  await expect(lib.getByRole('status')).toContainText('Videos can’t be copied');
  await lib.getByRole('radio', { name: 'Screenshots' }).click();
  await expect(lib.getByRole('option')).toHaveCount(1);
  await expect(lib.getByRole('option').first()).toContainText(/at 0:01/);

  // A click on the video's picture opens its page.
  await lib.getByRole('radio', { name: 'Videos' }).click();
  await vp.close();
  const videoPage = context.waitForEvent('page');
  await lib.getByRole('option').first().locator('.thumb').click();
  expect((await videoPage).url()).toContain('/video.html#');
});

test('discard throws the recording away', async ({ page, prism }) => {
  await page.goto(LONG);
  const started = prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    return (globalThis as any).__prismTest.startRecording(tab);
  }, LONG);
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  expect(await started).toEqual({ ok: true });
  await page.waitForTimeout(1500);
  const id = await prism.sw.evaluate(() => (globalThis as any).__prismTest.stopRecording(false));
  expect(id).toBeNull();
  expect(await prism.sw.evaluate(() => chrome.action.getBadgeText({}))).toBe('');
});

test('camera bubble and mic: bubble on the page (and after a page load), voice mixed in, gone on stop', async ({ page, prism }) => {
  await prism.sw.evaluate(async () => {
    const { prefs = {} } = await chrome.storage.local.get('prefs');
    await chrome.storage.local.set({ prefs: { ...prefs, recCamera: true, recMic: true } });
  });
  await page.goto(LONG);
  const t0 = Date.now();
  const started = prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    return (globalThis as any).__prismTest.startRecording(tab);
  }, LONG);
  await expect(page.locator('prism-bubble')).toHaveCount(1); // up before the countdown
  await page.keyboard.press('Enter');
  expect(await started).toEqual({ ok: true });
  expect((await prism.waitForLog('record', t0)).detail).toMatch(/· mic · camera$/);

  // The bubble is showing a live camera picture (and no error note).
  const bubbleFrame = () => page.frames().find((f) => f.url().includes('/bubble.html'));
  await expect.poll(async () => bubbleFrame()?.evaluate(() => (document.querySelector('video') as HTMLVideoElement).videoWidth > 0 && document.querySelector('p')!.hidden), { timeout: 5000 }).toBe(true);

  // The camera drops mid-recording: the bubble reconnects by itself and logs it.
  const tDrop = Date.now();
  await bubbleFrame()!.evaluate(() => ((document.querySelector('video') as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0]!.stop());
  await expect.poll(async () => (await prism.log()).some((e) => e.spike === 'record' && e.at > tDrop && e.detail.includes('camera reconnected')), { timeout: 6000 }).toBe(true);
  await expect.poll(() => bubbleFrame()?.evaluate(() => ((document.querySelector('video') as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0]!.readyState)).toBe('live');

  // A page load: the bubble comes back on the new page.
  await page.goto(`${PARENT}/login.html`);
  await expect(page.locator('prism-bubble')).toHaveCount(1);

  await prism.sw.evaluate(() => (globalThis as any).__prismTest.stopRecording(false));
  await expect(page.locator('prism-bubble')).toHaveCount(0);
  await page.reload();
  await page.waitForTimeout(500);
  await expect(page.locator('prism-bubble')).toHaveCount(0); // no longer injected on new pages
});

test('camera can’t start (the site blocks it): nothing is recorded, the page says why', async ({ page, prism }) => {
  await prism.sw.evaluate(async () => {
    const { prefs = {} } = await chrome.storage.local.get('prefs');
    await chrome.storage.local.set({ prefs: { ...prefs, recCamera: true, recMic: false } });
  });
  const url = `${LONG}?nocamera`;
  await page.goto(url);
  const r = await prism.sw.evaluate(async (u: string) => {
    const [tab] = await chrome.tabs.query({ url: u });
    return (globalThis as any).__prismTest.startRecording(tab);
  }, url);
  expect(r.ok).toBe(false);
  expect(r.error).toContain('blocks the camera');
  await expect(page.locator('prism-notice')).toHaveCount(1);
  await expect(page.locator('prism-bubble')).toHaveCount(0);
  await expect(page.locator('prism-countdown')).toHaveCount(0);
  expect(await prism.sw.evaluate(() => chrome.action.getBadgeText({}))).toBe('');
  expect(await prism.sw.evaluate(() => chrome.storage.session.get('recSession'))).toEqual({});
});

test('mic only: allowed on the page, nothing stays on screen, the voice is recorded', async ({ page, prism }) => {
  await prism.sw.evaluate(async () => {
    const { prefs = {} } = await chrome.storage.local.get('prefs');
    await chrome.storage.local.set({ prefs: { ...prefs, recCamera: false, recMic: true } });
  });
  await page.goto(LONG);
  const t0 = Date.now();
  const started = prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    return (globalThis as any).__prismTest.startRecording(tab);
  }, LONG);
  await expect(page.locator('prism-countdown')).toHaveCount(1);
  await expect(page.locator('prism-bubble')).toHaveCount(0); // the mic frame left once allowed
  await page.keyboard.press('Enter');
  expect(await started).toEqual({ ok: true });
  expect((await prism.waitForLog('record', t0)).detail).toMatch(/· mic$/);
  await prism.sw.evaluate(() => (globalThis as any).__prismTest.stopRecording(false));
});

test('camera lost mid-recording: the recording pauses, the bubble goes, the page says why', async ({ page, prism }) => {
  await prism.sw.evaluate(async () => {
    const { prefs = {} } = await chrome.storage.local.get('prefs');
    await chrome.storage.local.set({ prefs: { ...prefs, recCamera: true, recMic: false } });
  });
  await page.goto(LONG);
  const started = prism.sw.evaluate(async (url: string) => {
    const [tab] = await chrome.tabs.query({ url });
    return (globalThis as any).__prismTest.startRecording(tab);
  }, LONG);
  await expect(page.locator('prism-countdown')).toHaveCount(1);
  await page.keyboard.press('Enter');
  expect(await started).toEqual({ ok: true });
  // What the bubble reports when it can't get the camera back.
  const frame = page.frames().find((f) => f.url().includes('/bubble.html'))!;
  await frame.evaluate(() => parent.postMessage({ prismBubble: 'lost', text: 'the camera was lost' }, '*'));
  await expect(page.locator('prism-bubble')).toHaveCount(0);
  await expect(page.locator('prism-notice')).toHaveCount(1);
  await expect.poll(() => prism.sw.evaluate(() => chrome.action.getBadgeText({}))).toBe('❚❚');
  await prism.sw.evaluate(() => (globalThis as any).__prismTest.stopRecording(false));
});
