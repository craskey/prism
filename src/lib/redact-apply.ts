// Turning detections into "****" mask layers on a capture: the original stays untouched, the masks
// are ordinary editor layers (removable), and the rendered copy is what reaches the clipboard.

import type { Edit } from './captures';
import { AUTO_BLUR, type Sensitive } from './redact';
import { drawMask, sampleColors, type Box } from './mask';
import { pixelatePatch } from './pixelate';

// Two ways to hide: Redact ("****" in the area's own colours; also what Prism uses automatically)
// and Mask (a solid block of paint, gray by default, colour remembered). Older captures may still
// hold pixelated blur layers; those keep rendering, but nothing new is blurred: blur can leak.
export const PAINTS = ['#9B9BA3', '#0E0E12', '#FFFFFF', '#FF3B30', '#6B8AFF'];
const PAINT_KEY = 'maskPaint';

export async function getMaskPaint(): Promise<string> {
  const v = (await browser.storage.local.get(PAINT_KEY))[PAINT_KEY] as string | undefined;
  return v && PAINTS.includes(v) ? v : PAINTS[0]!;
}
export const setMaskPaint = (paint: string) => browser.storage.local.set({ [PAINT_KEY]: paint });

const clampTo = (b: Box, w: number, h: number): Box => {
  const x = Math.max(0, Math.min(w, b.x));
  const y = Math.max(0, Math.min(h, b.y));
  return { x, y, width: Math.min(w - x, b.width), height: Math.min(h - y, b.height) };
};

export function maskLayer(img: CanvasImageSource & { width: number; height: number }, box: Box) {
  const b = clampTo(box, img.width, img.height);
  return { id: crypto.randomUUID().slice(0, 8), type: 'mask' as const, box: b, ...sampleColors(img, b), color: '', stroke: 0 };
}

export function paintLayer(img: { width: number; height: number }, box: Box, paint: string) {
  return { id: crypto.randomUUID().slice(0, 8), type: 'paint' as const, box: clampTo(box, img.width, img.height), color: paint, stroke: 0 };
}

// Legacy blur layers (older captures) are re-made from the original when moved.
export async function reblur(img: ImageBitmap, box: Box) {
  const b = clampTo(box, img.width, img.height);
  return { type: 'blur' as const, box: b, patch: await pixelatePatch(img, b), color: '', stroke: 0 };
}

export async function applyAutoRedact(original: Blob, sensitive: Sensitive[]): Promise<{ rendered: Blob; edit?: Edit; hidden: number }> {
  const auto = sensitive.filter((s) => AUTO_BLUR.includes(s.kind));
  if (!auto.length) return { rendered: original, hidden: 0 };
  const bmp = await createImageBitmap(original);
  try {
    const layers = auto.map((s) => maskLayer(bmp, s.box)).filter((l) => l.box.width >= 1 && l.box.height >= 1);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    for (const l of layers) drawMask(ctx, l.box, l);
    return { rendered: await c.convertToBlob({ type: 'image/png' }), edit: { layers, crop: null }, hidden: layers.length };
  } finally {
    bmp.close();
  }
}

// Layers that hide what's beneath them.
export const HIDING = new Set(['blur', 'mask', 'paint']);

// True when a hiding layer covers most of the box (so the detection counts as handled). 60%, not more:
// a mask drawn by hand over the text is usually a bit smaller than the detected box.
export function isCovered(box: Box, layers: { type: string; box?: Box }[]) {
  return layers.some((l) => {
    if (!HIDING.has(l.type) || !l.box) return false;
    const x0 = Math.max(box.x, l.box.x);
    const y0 = Math.max(box.y, l.box.y);
    const x1 = Math.min(box.x + box.width, l.box.x + l.box.width);
    const y1 = Math.min(box.y + box.height, l.box.y + l.box.height);
    return x1 > x0 && y1 > y0 && ((x1 - x0) * (y1 - y0)) / (box.width * box.height) > 0.6;
  });
}
