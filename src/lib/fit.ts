// How large to show a capture in the viewer. Pure numbers, so it can be tested without a browser.

export type Size = { width: number; height: number };

const LONG_PAGE = 1.5; // taller than this many windows (at full width) counts as a long page

// What to multiply the image's size by. Never above 1, so a small capture isn't blown up.
// A long page fits the width only and scrolls: shrunk to fit whole, its text would be unreadable.
export function fitScale(image: Size, room: Size): number {
  const fitWidth = Math.min(1, room.width / image.width);
  const fitBoth = Math.min(fitWidth, room.height / image.height);
  const isLongPage = image.height * fitWidth > room.height * LONG_PAGE;
  return isLongPage ? fitWidth : fitBoth;
}

const MAX_ZOOM = 8;

// Between "fits the window" (1) and 8 times that. Rounded finely: a slow pinch is many tiny steps,
// and rounding to whole percents would lose them.
export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(1, Math.round(zoom * 10_000) / 10_000));
}

const PINCH_SPEED = 0.01;
const MAX_WHEEL_STEP = 25; // a mouse wheel sends about 100 per notch, a trackpad pinch only a few

// What a pinch (or Ctrl + wheel) step multiplies the zoom by: above 1 zooms in, below 1 zooms out.
export function pinchFactor(deltaY: number): number {
  const amount = Math.min(Math.abs(deltaY), MAX_WHEEL_STEP) * PINCH_SPEED;
  const fingersSpread = deltaY < 0;
  return fingersSpread ? 1 + amount : 1 - amount;
}
