// Turning detections into blur layers on a capture: the original stays untouched, the blurs are
// ordinary editor layers (removable), and the rendered copy is what reaches the clipboard.

import type { Edit } from './captures';
import { AUTO_BLUR, type Sensitive } from './redact';
import { pixelatePatch, renderPixelated, type Box } from './pixelate';

const clampTo = (b: Box, w: number, h: number): Box => {
  const x = Math.max(0, Math.min(w, b.x));
  const y = Math.max(0, Math.min(h, b.y));
  return { x, y, width: Math.min(w - x, b.width), height: Math.min(h - y, b.height) };
};

export async function applyAutoBlur(original: Blob, sensitive: Sensitive[]): Promise<{ rendered: Blob; edit?: Edit; blurred: number }> {
  const auto = sensitive.filter((s) => AUTO_BLUR.includes(s.kind));
  if (!auto.length) return { rendered: original, blurred: 0 };
  const bmp = await createImageBitmap(original);
  try {
    const boxes = auto.map((s) => clampTo(s.box, bmp.width, bmp.height)).filter((b) => b.width >= 1 && b.height >= 1);
    const rendered = await renderPixelated(bmp, boxes);
    const layers = await Promise.all(
      boxes.map(async (box) => ({ id: crypto.randomUUID().slice(0, 8), type: 'blur' as const, box, patch: await pixelatePatch(bmp, box), color: '', stroke: 0 })),
    );
    return { rendered, edit: { layers, crop: null }, blurred: boxes.length };
  } finally {
    bmp.close();
  }
}

// True when a blur layer covers most of the box (so the detection counts as handled).
export function isCovered(box: Box, layers: { type: string; box?: Box }[]) {
  return layers.some((l) => {
    if (l.type !== 'blur' || !l.box) return false;
    const x0 = Math.max(box.x, l.box.x);
    const y0 = Math.max(box.y, l.box.y);
    const x1 = Math.min(box.x + box.width, l.box.x + l.box.width);
    const y1 = Math.min(box.y + box.height, l.box.y + l.box.height);
    return x1 > x0 && y1 > y0 && ((x1 - x0) * (y1 - y0)) / (box.width * box.height) > 0.8;
  });
}
