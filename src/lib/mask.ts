// Redaction as "****": the region is painted in its own background colour with asterisks in its own
// text colour, so a hidden key reads like a masked field rather than a glitch.
// One set of measurements drives both the SVG (editor, exports) and canvas (service worker) renders.

export type Box = { x: number; y: number; width: number; height: number };
export type MaskColors = { bg: string; fg: string };

const FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

// Asterisks sit high in most fonts; this nudge centres them on the line.
function metrics(box: Box) {
  const size = box.height * 0.8;
  const pad = Math.min(box.height * 0.2, box.width * 0.1);
  const count = Math.max(3, Math.floor((box.width - pad * 2) / (size * 0.6)));
  return { size, x: box.x + pad, y: box.y + box.height / 2 + size * 0.12, text: '*'.repeat(count) };
}

export function maskSvg(id: string, box: Box, c: MaskColors): string {
  const m = metrics(box);
  return `<g data-id="${id}"><rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="${box.height * 0.08}" fill="${c.bg}"/><text x="${m.x}" y="${m.y}" fill="${c.fg}" font-family="${FONT}" font-size="${m.size}" font-weight="600" dominant-baseline="central" textLength="${box.width - (m.x - box.x) * 2}" lengthAdjust="spacing">${m.text}</text></g>`;
}

export function drawMask(ctx: OffscreenCanvasRenderingContext2D, box: Box, c: MaskColors) {
  const m = metrics(box);
  ctx.save();
  ctx.fillStyle = c.bg;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.width, box.height, box.height * 0.08);
  ctx.fill();
  ctx.fillStyle = c.fg;
  ctx.font = `600 ${m.size}px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.letterSpacing = '0px';
  // Spread the asterisks across the box, as the SVG's textLength does.
  const w = box.width - (m.x - box.x) * 2;
  const step = w / m.text.length;
  for (let i = 0; i < m.text.length; i++) ctx.fillText('*', m.x + i * step, m.y);
  ctx.restore();
}

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

// Background = the most common colour around the box's edge; text = the pixel inside that differs
// most from it. Falls back to black or white text when the box is one flat colour.
export function sampleColors(img: CanvasImageSource & { width: number; height: number }, box: Box): MaskColors {
  const x0 = Math.max(0, Math.floor(box.x) - 1);
  const y0 = Math.max(0, Math.floor(box.y) - 1);
  const x1 = Math.min(img.width, Math.ceil(box.x + box.width) + 1);
  const y1 = Math.min(img.height, Math.ceil(box.y + box.height) + 1);
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, x0, y0, w, h, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const at = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return [d[i]!, d[i + 1]!, d[i + 2]!] as const;
  };

  const counts = new Map<number, { n: number; c: readonly [number, number, number] }>();
  const vote = (x: number, y: number) => {
    const c = at(x, y);
    const key = ((c[0] >> 3) << 10) | ((c[1] >> 3) << 5) | (c[2] >> 3);
    const e = counts.get(key);
    if (e) e.n++;
    else counts.set(key, { n: 1, c });
  };
  for (let x = 0; x < w; x++) vote(x, 0), vote(x, h - 1);
  for (let y = 1; y < h - 1; y++) vote(0, y), vote(w - 1, y);
  const bg = [...counts.values()].sort((a, b) => b.n - a.n)[0]!.c;

  let fg = bg;
  let best = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const c = at(x, y);
      const dist = Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]);
      if (dist > best) (best = dist), (fg = c);
    }
  if (best < 90) {
    const lum = 0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2];
    fg = lum > 140 ? [20, 20, 26] : [236, 236, 241];
  }
  return { bg: hex(...bg), fg: hex(...fg) };
}
