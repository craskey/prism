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

// Between "fits the window" (1) and 8 times that. Rounded, so zooming in and back out lands on exactly 1.
export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(1, Math.round(zoom * 100) / 100));
}
