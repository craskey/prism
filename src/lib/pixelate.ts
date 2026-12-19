// Pixelation used by the editor's Blur tool and by auto-redact, so both look the same.
// OffscreenCanvas only, so it runs in pages, the content script and the service worker.

import { blobToDataUrl } from './image';

export type Box = { x: number; y: number; width: number; height: number };

// Blocks scale with the region so text is unreadable at any size.
const blockFor = (w: number, h: number) => Math.max(6, Math.round(Math.min(w, h) / 6));

// Draws the pixelated region of `img` onto `ctx` at (dx, dy).
export function pixelateInto(ctx: OffscreenCanvasRenderingContext2D, img: CanvasImageSource, box: Box, dx = box.x, dy = box.y) {
  const w = Math.max(1, Math.round(box.width));
  const h = Math.max(1, Math.round(box.height));
  const block = blockFor(w, h);
  const small = new OffscreenCanvas(Math.max(1, Math.ceil(w / block)), Math.max(1, Math.ceil(h / block)));
  small.getContext('2d')!.drawImage(img, box.x, box.y, w, h, 0, 0, small.width, small.height);
  const smoothing = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, dx, dy, w, h);
  ctx.imageSmoothingEnabled = smoothing;
}

// A standalone patch (data URL) for an editor blur layer.
export async function pixelatePatch(img: CanvasImageSource, box: Box): Promise<string> {
  const c = new OffscreenCanvas(Math.max(1, Math.round(box.width)), Math.max(1, Math.round(box.height)));
  pixelateInto(c.getContext('2d')!, img, box, 0, 0);
  return blobToDataUrl(await c.convertToBlob({ type: 'image/png' }));
}

// The whole image with some regions pixelated: what gets copied when secrets are found.
export async function renderPixelated(img: ImageBitmap, boxes: Box[]): Promise<Blob> {
  const c = new OffscreenCanvas(img.width, img.height);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  for (const b of boxes) pixelateInto(ctx, img, b);
  return c.convertToBlob({ type: 'image/png' });
}
