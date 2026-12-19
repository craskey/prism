// Turning detections into "****" mask layers on a capture: the original stays untouched, the masks
// are ordinary editor layers (removable), and the rendered copy is what reaches the clipboard.

import type { Edit } from './captures';
import { AUTO_BLUR, type Sensitive } from './redact';
import { drawMask, sampleColors, type Box } from './mask';
import { pixelateInto, pixelatePatch } from './pixelate';

// How redactions look: "****" (default) or pixelated blur. One remembered choice for the Redact
// tool, automatic redaction and "Hide all".
export type RedactStyle = 'stars' | 'blur';
const STYLE_KEY = 'redactStyle';
export async function getRedactStyle(): Promise<RedactStyle> {
  const v = (await browser.storage.local.get(STYLE_KEY))[STYLE_KEY];
  return v === 'blur' ? 'blur' : 'stars';
}
export const setRedactStyle = (style: RedactStyle) => browser.storage.local.set({ [STYLE_KEY]: style });

const clampTo = (b: Box, w: number, h: number): Box => {
  const x = Math.max(0, Math.min(w, b.x));
  const y = Math.max(0, Math.min(h, b.y));
  return { x, y, width: Math.min(w - x, b.width), height: Math.min(h - y, b.height) };
};

export function maskLayer(img: CanvasImageSource & { width: number; height: number }, box: Box) {
  const b = clampTo(box, img.width, img.height);
  return { id: crypto.randomUUID().slice(0, 8), type: 'mask' as const, box: b, ...sampleColors(img, b), color: '', stroke: 0 };
}

export async function redactLayer(img: ImageBitmap, box: Box, style: RedactStyle) {
  if (style === 'stars') return maskLayer(img, box);
  const b = clampTo(box, img.width, img.height);
  return { id: crypto.randomUUID().slice(0, 8), type: 'blur' as const, box: b, patch: await pixelatePatch(img, b), color: '', stroke: 0 };
}

export async function applyAutoRedact(original: Blob, sensitive: Sensitive[], style: RedactStyle = 'stars'): Promise<{ rendered: Blob; edit?: Edit; hidden: number }> {
  const auto = sensitive.filter((s) => AUTO_BLUR.includes(s.kind));
  if (!auto.length) return { rendered: original, hidden: 0 };
  const bmp = await createImageBitmap(original);
  try {
    const layers = (await Promise.all(auto.map((s) => redactLayer(bmp, s.box, style)))).filter((l) => l.box.width >= 1 && l.box.height >= 1);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    for (const l of layers) l.type === 'mask' ? drawMask(ctx, l.box, l) : pixelateInto(ctx, bmp, l.box);
    return { rendered: await c.convertToBlob({ type: 'image/png' }), edit: { layers, crop: null }, hidden: layers.length };
  } finally {
    bmp.close();
  }
}

// Layers that hide what's beneath them.
export const HIDING = new Set(['blur', 'mask']);

// True when a hiding layer covers most of the box (so the detection counts as handled).
export function isCovered(box: Box, layers: { type: string; box?: Box }[]) {
  return layers.some((l) => {
    if (!HIDING.has(l.type) || !l.box) return false;
    const x0 = Math.max(box.x, l.box.x);
    const y0 = Math.max(box.y, l.box.y);
    const x1 = Math.min(box.x + box.width, l.box.x + l.box.width);
    const y1 = Math.min(box.y + box.height, l.box.y + l.box.height);
    return x1 > x0 && y1 > y0 && ((x1 - x0) * (y1 - y0)) / (box.width * box.height) > 0.8;
  });
}
