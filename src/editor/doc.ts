// Editor document: annotation layers over an untouched original (SPEC §5.3).

import { maskSvg } from '@/lib/mask';
// All coordinates are in image pixels. One renderer (`layersSvg`) draws both the screen and the export,
// so what you see is exactly what gets copied.

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; width: number; height: number };

type Base = { id: string; color: string; stroke: number };
export type Layer =
  | (Base & { type: 'arrow'; a: Pt; b: Pt })
  | (Base & { type: 'box'; box: Box })
  | (Base & { type: 'text'; at: Pt; text: string; size: number })
  | (Base & { type: 'blur'; box: Box; patch: string })
  | (Base & { type: 'step'; at: Pt; r: number })
  | (Base & { type: 'pen'; points: Pt[] })
  | (Base & { type: 'highlight'; box: Box }) // marker behind text
  | (Base & { type: 'spotlight'; box: Box }) // everything outside all spotlights is dimmed
  // Naming: the Redact tool makes 'mask' layers (****); the Mask tool makes 'paint' layers (solid).
  // 'mask' predates the Mask tool and is kept so saved captures still load.
  | (Base & { type: 'mask'; box: Box; bg: string; fg: string })
  | (Base & { type: 'paint'; box: Box });

// A share-ready frame around the export: padding, background, rounded corners, soft shadow.
export type Frame = 'soft' | 'dark' | 'spectrum';
export const FRAMES: Record<Frame, string[]> = {
  soft: ['#EEF2FF', '#F7EEFF'],
  dark: ['#1C1C24', '#0B0B0F'],
  spectrum: ['#5EE0FF', '#5B7CFF', '#7A4DFF'],
};

export type Doc = { layers: Layer[]; crop: Box | null; frame?: Frame | null };

// Frame geometry, relative to the image so it looks the same at any size.
export function frameMetrics(w: number, h: number) {
  return { pad: Math.round(Math.max(w, h) * 0.055), radius: Math.max(6, Math.round(Math.min(w, h) * 0.018)) };
}

export const frameCss = (f: Frame) => `linear-gradient(135deg, ${FRAMES[f].join(', ')})`;

export const COLORS = ['#FF3B30', '#FFB020', '#3DF5B0', '#6B8AFF', '#ECECF1', '#0E0E12'];
// Marker inks: light enough that text stays readable through them.
export const MARKERS = ['#FFE500', '#7CFFB2', '#FF8AD8', '#8FD3FF'];
const SPOTLIGHT_DIM = 'rgba(14,14,18,0.6)';

export const uid = () => crypto.randomUUID().slice(0, 8);

export function normBox(a: Pt, b: Pt): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Step numbers follow layer order, so deleting ② renumbers ③ to ②.
export function stepNumbers(layers: Layer[]) {
  const n = new Map<string, number>();
  let i = 0;
  for (const l of layers) if (l.type === 'step') n.set(l.id, ++i);
  return n;
}

function arrowSvg(l: Extract<Layer, { type: 'arrow' }>) {
  const dx = l.b.x - l.a.x;
  const dy = l.b.y - l.a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const head = Math.min(len * 0.45, l.stroke * 4.5);
  const wing = head * 0.6;
  // The shaft stops inside the head so its square end never pokes out of the point.
  const sx = l.b.x - ux * head * 0.8;
  const sy = l.b.y - uy * head * 0.8;
  const p1 = `${l.b.x - ux * head - uy * wing},${l.b.y - uy * head + ux * wing}`;
  const p2 = `${l.b.x - ux * head + uy * wing},${l.b.y - uy * head - ux * wing}`;
  return `<g data-id="${l.id}"><line x1="${l.a.x}" y1="${l.a.y}" x2="${sx}" y2="${sy}" stroke="${l.color}" stroke-width="${l.stroke}" stroke-linecap="round"/><polygon points="${l.b.x},${l.b.y} ${p1} ${p2}" fill="${l.color}" stroke="${l.color}" stroke-width="${l.stroke * 0.5}" stroke-linejoin="round"/></g>`;
}

// Light text gets a dark halo and dark text a light one, so labels read on any background.
const halo = (color: string) => (['#ECECF1', '#FFB020', '#3DF5B0'].includes(color) ? '#0E0E12' : '#FFFFFF');

// Paint order: content-like layers first (blurs and markers belong to the picture), then the
// spotlight dimming over all of that, then ink (arrows, boxes, text, steps, pen) on top, so an arrow
// can point from the dark into the light.
const CONTENT = new Set(['blur', 'mask', 'paint', 'highlight']);

export function layersSvg(layers: Layer[], size: { width: number; height: number }): string {
  const steps = stepNumbers(layers);
  const spots = layers.filter((l) => l.type === 'spotlight');
  const content = layers.filter((l) => CONTENT.has(l.type));
  const ink = layers.filter((l) => l.type !== 'spotlight' && !CONTENT.has(l.type));
  const draw = (list: Layer[]) => list.map((l) => one(l, steps)).join('');

  let out = draw(content);
  if (spots.length) {
    // A mask handles overlapping spotlights cleanly (an even-odd path would re-dim the overlap).
    const holes = spots.map((l) => `<rect x="${l.box.x}" y="${l.box.y}" width="${l.box.width}" height="${l.box.height}" rx="${Math.min(l.box.width, l.box.height) * 0.04}" fill="#000"/>`).join('');
    out += `<mask id="prism-spot" maskUnits="userSpaceOnUse" x="0" y="0" width="${size.width}" height="${size.height}"><rect width="${size.width}" height="${size.height}" fill="#fff"/>${holes}</mask>`;
    out += `<rect width="${size.width}" height="${size.height}" fill="${SPOTLIGHT_DIM}" mask="url(#prism-spot)"/>`;
    out += spots.map((l) => `<rect data-id="${l.id}" x="${l.box.x}" y="${l.box.y}" width="${l.box.width}" height="${l.box.height}" fill="none"/>`).join('');
  }
  return out + draw(ink);
}

function one(l: Layer, steps: Map<string, number>): string {
  switch (l.type) {
    case 'mask':
      return maskSvg(l.id, l.box, l);
    case 'paint':
      return `<rect data-id="${l.id}" x="${l.box.x}" y="${l.box.y}" width="${l.box.width}" height="${l.box.height}" rx="${Math.min(l.box.width, l.box.height) * 0.08}" fill="${l.color}"/>`;
    case 'highlight':
      return `<rect data-id="${l.id}" x="${l.box.x}" y="${l.box.y}" width="${l.box.width}" height="${l.box.height}" rx="${l.box.height * 0.12}" fill="${l.color}" fill-opacity="0.5" style="mix-blend-mode:multiply"/>`;
    case 'arrow':
      return arrowSvg(l);
    case 'box':
      return `<rect data-id="${l.id}" x="${l.box.x}" y="${l.box.y}" width="${l.box.width}" height="${l.box.height}" rx="${l.stroke}" fill="none" stroke="${l.color}" stroke-width="${l.stroke}"/>`;
    case 'blur':
      return `<image data-id="${l.id}" href="${l.patch}" x="${l.box.x}" y="${l.box.y}" width="${l.box.width}" height="${l.box.height}" preserveAspectRatio="none" style="image-rendering:pixelated"/>`;
    case 'step': {
      const n = steps.get(l.id)!;
      return `<g data-id="${l.id}"><circle cx="${l.at.x}" cy="${l.at.y}" r="${l.r}" fill="${l.color}" stroke="#FFFFFF" stroke-width="${l.r * 0.12}"/><text x="${l.at.x}" y="${l.at.y}" fill="${halo(l.color) === '#FFFFFF' ? '#FFFFFF' : '#0E0E12'}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif" font-weight="600" font-size="${l.r * 1.1}" text-anchor="middle" dominant-baseline="central">${n}</text></g>`;
    }
    case 'pen':
      return `<polyline data-id="${l.id}" points="${l.points.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${l.color}" stroke-width="${l.stroke}" stroke-linecap="round" stroke-linejoin="round"/>`;
    case 'text': {
      const lines = l.text.split('\n');
      const tspans = lines.map((line, i) => `<tspan x="${l.at.x}" dy="${i === 0 ? 0 : l.size * 1.25}">${esc(line) || ' '}</tspan>`).join('');
      return `<text data-id="${l.id}" x="${l.at.x}" y="${l.at.y}" fill="${l.color}" stroke="${halo(l.color)}" stroke-width="${l.size * 0.16}" paint-order="stroke" stroke-linejoin="round" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif" font-weight="600" font-size="${l.size}" dominant-baseline="hanging">${tspans}</text>`;
    }
    default:
      return '';
  }
}

// Bounding box used for selection outlines and moving.
export function bounds(l: Layer): Box {
  switch (l.type) {
    case 'arrow':
      return normBox(l.a, l.b);
    case 'box':
    case 'blur':
    case 'mask':
    case 'paint':
    case 'highlight':
    case 'spotlight':
      return l.box;
    case 'step':
      return { x: l.at.x - l.r, y: l.at.y - l.r, width: l.r * 2, height: l.r * 2 };
    case 'pen': {
      const xs = l.points.map((p) => p.x);
      const ys = l.points.map((p) => p.y);
      return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    }
    case 'text': {
      const lines = l.text.split('\n');
      const w = Math.max(...lines.map((s) => s.length)) * l.size * 0.58;
      return { x: l.at.x, y: l.at.y, width: w, height: lines.length * l.size * 1.25 };
    }
  }
}

function distToSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

// Topmost layer under the point. Outlines (box, arrow, pen) are hit near their strokes only,
// so you can still click things inside an outlined box.
export function hitTest(layers: Layer[], p: Pt, tol: number): Layer | null {
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i]!;
    const t = tol + l.stroke;
    switch (l.type) {
      case 'arrow':
        if (distToSegment(p, l.a, l.b) <= t) return l;
        break;
      case 'pen':
        for (let j = 1; j < l.points.length; j++) if (distToSegment(p, l.points[j - 1]!, l.points[j]!) <= t) return l;
        break;
      case 'box':
      case 'spotlight': {
        // Hit near the edge only, so what's inside stays clickable (text, other annotations).
        const { x, y, width: w, height: h } = l.box;
        const inside = p.x >= x - t && p.x <= x + w + t && p.y >= y - t && p.y <= y + h + t;
        const innerHole = p.x > x + t && p.x < x + w - t && p.y > y + t && p.y < y + h - t;
        if (inside && !innerHole) return l;
        break;
      }
      default: {
        const b = bounds(l);
        if (p.x >= b.x - tol && p.x <= b.x + b.width + tol && p.y >= b.y - tol && p.y <= b.y + b.height + tol) return l;
      }
    }
  }
  return null;
}

export function moved(l: Layer, dx: number, dy: number): Layer {
  const m = (p: Pt) => ({ x: p.x + dx, y: p.y + dy });
  switch (l.type) {
    case 'arrow':
      return { ...l, a: m(l.a), b: m(l.b) };
    case 'box':
    case 'blur':
    case 'mask':
    case 'paint':
    case 'highlight':
    case 'spotlight':
      return { ...l, box: { ...l.box, x: l.box.x + dx, y: l.box.y + dy } };
    case 'step':
    case 'text':
      return { ...l, at: m(l.at) };
    case 'pen':
      return { ...l, points: l.points.map(m) };
  }
}

// Flatten original + layers (+ crop) into a PNG.
// `withFrame: false` gives the picture alone (used where coordinates must line up, e.g. Live Text).
export async function exportPng(img: ImageBitmap, doc: Doc, withFrame = true): Promise<Blob> {
  const crop = doc.crop ?? { x: 0, y: 0, width: img.width, height: img.height };
  const canvas = new OffscreenCanvas(Math.round(crop.width), Math.round(crop.height));
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, -crop.x, -crop.y);
  if (doc.layers.length) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${img.width}" height="${img.height}" viewBox="0 0 ${img.width} ${img.height}">${layersSvg(doc.layers, img)}</svg>`;
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
      const el = new Image();
      el.src = url;
      await el.decode();
      ctx.drawImage(el, -crop.x, -crop.y, img.width, img.height);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  if (doc.frame && withFrame) return framed(canvas, doc.frame);
  return canvas.convertToBlob({ type: 'image/png' });
}

async function framed(inner: OffscreenCanvas, frame: Frame): Promise<Blob> {
  const { width: w, height: h } = inner;
  const { pad, radius } = frameMetrics(w, h);
  const out = new OffscreenCanvas(w + pad * 2, h + pad * 2);
  const ctx = out.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, out.width, out.height);
  FRAMES[frame].forEach((c, i, all) => g.addColorStop(i / (all.length - 1), c));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, out.width, out.height);
  // Shadow from a filled shape, then the image clipped to the same rounded shape on top.
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
  ctx.shadowBlur = pad * 0.5;
  ctx.shadowOffsetY = pad * 0.15;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.roundRect(pad, pad, w, h, radius);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(pad, pad, w, h, radius);
  ctx.clip();
  ctx.drawImage(inner, pad, pad);
  ctx.restore();
  return out.convertToBlob({ type: 'image/png' });
}
