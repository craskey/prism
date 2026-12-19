// Pixel helpers that run anywhere OffscreenCanvas exists (service worker, offscreen doc, pages).

import type { Rect } from './messages';

// Chrome's canvas limit; full pages taller than this are clipped (logged as a spike finding).
export const MAX_CANVAS_HEIGHT = 32_767;

export const dataUrlToBlob = async (dataUrl: string) => (await fetch(dataUrl)).blob();

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(bin)}`;
}

// Scale comes from the bitmap itself: captureVisibleTab does not always return devicePixelRatio-sized images.
export async function crop(dataUrl: string, rect: Rect, viewportWidth: number): Promise<{ blob: Blob; scale: number }> {
  const bmp = await createImageBitmap(await dataUrlToBlob(dataUrl));
  const scale = bmp.width / viewportWidth;
  const sx = Math.max(0, Math.round(rect.x * scale));
  const sy = Math.max(0, Math.round(rect.y * scale));
  const sw = Math.min(bmp.width - sx, Math.round(rect.width * scale));
  const sh = Math.min(bmp.height - sy, Math.round(rect.height * scale));
  const canvas = new OffscreenCanvas(Math.max(1, sw), Math.max(1, sh));
  canvas.getContext('2d')!.drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  bmp.close();
  return { blob: await canvas.convertToBlob({ type: 'image/png' }), scale };
}

// Collects viewport-sized frames at known scroll offsets (CSS px) into one tall image.
// The canvas is sized from the first frame, so output keeps the frames' real resolution.
export class Stitcher {
  private canvas?: OffscreenCanvas;
  private ctx?: OffscreenCanvasRenderingContext2D;
  scale = 1;
  clipped = false;

  constructor(
    private viewportWidth: number,
    private totalHeight: number,
  ) {}

  add(frame: CanvasImageSource, frameWidth: number, frameHeight: number, scrollY: number) {
    if (!this.canvas) {
      this.scale = frameWidth / this.viewportWidth;
      const h = Math.round(this.totalHeight * this.scale);
      this.clipped = h > MAX_CANVAS_HEIGHT;
      this.canvas = new OffscreenCanvas(frameWidth, Math.min(h, MAX_CANVAS_HEIGHT));
      this.ctx = this.canvas.getContext('2d')!;
    }
    this.ctx!.drawImage(frame, 0, Math.round(scrollY * this.scale), frameWidth, frameHeight);
  }

  finish = () => this.canvas!.convertToBlob({ type: 'image/png' });
}
