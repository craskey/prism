// Getting a flow out (SPEC §7.5): one tall image, Markdown / rich-text steps. Pages only (uses the DOM).

import type { Capture } from './captures';
import { exportPng, type Doc } from '@/editor/doc';
import { caption, type Flow, type FlowStep } from './flows';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';

const mark = (s: FlowStep) => (s.outcome === 'pass' ? '✓' : s.outcome === 'fail' ? '✗' : '');
const plain = (md: string) => md.replace(/\*\*/g, '');
const stepText = (s: FlowStep, i: number) => caption(s.actions) || (i === 0 ? 'Start' : 'No actions recorded');

export function flowMarkdown(flow: Flow): string {
  const lines = flow.steps.map((s, i) => {
    const note = s.hint && s.outcome !== 'pass' ? ` — ${s.hint}` : '';
    return `${i + 1}. ${mark(s) ? `${mark(s)} ` : ''}${stepText(s, i)}${note}`;
  });
  return `## ${flow.name || 'Flow'}\n\n${lines.join('\n')}\n`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const bold = (md: string) => esc(md).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

export function flowHtml(flow: Flow): string {
  const items = flow.steps
    .map((s, i) => `<li>${mark(s) ? `${mark(s)} ` : ''}${bold(stepText(s, i))}${s.hint && s.outcome !== 'pass' ? ` — <i>${esc(s.hint)}</i>` : ''}</li>`)
    .join('');
  return `<h2>${esc(flow.name || 'Flow')}</h2><ol>${items}</ol>`;
}

// A capture as it looks with its edits (and without a share frame), at screen size.
export async function renderStep(c: Capture): Promise<ImageBitmap> {
  const bmp = await createImageBitmap(c.blob);
  if (!c.edit || (!c.edit.layers.length && !c.edit.crop)) return bmp;
  try {
    return await createImageBitmap(await exportPng(bmp, c.edit as Doc, false));
  } finally {
    bmp.close();
  }
}

const MAX_HEIGHT = 32_000; // canvas limit, with margin
const WIDTH = 1200;

// One tall picture: title, then each step's number, caption and screenshot.
export async function stitchFlow(flow: Flow, captures: Map<string, Capture>): Promise<Blob> {
  const pad = 40;
  const inner = WIDTH - pad * 2;
  const steps = (await Promise.all(flow.steps.map(async (s) => ({ s, c: captures.get(s.captureId) })))).filter((x) => x.c);
  const bitmaps = await Promise.all(steps.map((x) => renderStep(x.c!)));
  const measure = new OffscreenCanvas(1, 1).getContext('2d')!;
  const font = (size: number, weight = 500) => `${weight} ${size}px -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif`;

  // Wrap a caption to the content width.
  const wrap = (text: string) => {
    measure.font = font(20);
    const words = text.split(' ');
    const lines: string[] = [];
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (measure.measureText(next).width > inner - 56 && line) (lines.push(line), (line = w));
      else line = next;
    }
    if (line) lines.push(line);
    return lines;
  };

  const blocks = steps.map(({ s }, i) => {
    const lines = wrap(plain(stepText(s, i)));
    if (s.hint && s.outcome !== 'pass') lines.push(`⚠ ${s.hint}`);
    return lines;
  });
  const imgH = bitmaps.map((b) => Math.round(b.height * (Math.min(inner, b.width) / b.width)));
  let height = pad + 52 + 24;
  blocks.forEach((l, i) => (height += l.length * 28 + 16 + imgH[i]! + 40));
  height += pad;
  const shrink = Math.min(1, MAX_HEIGHT / height);

  const canvas = new OffscreenCanvas(WIDTH, Math.ceil(height * shrink));
  const ctx = canvas.getContext('2d')!;
  ctx.scale(shrink, shrink);
  ctx.fillStyle = '#F6F7FB';
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.fillStyle = '#14141A';
  ctx.font = font(32, 700);
  ctx.textBaseline = 'top';
  ctx.fillText(flow.name || 'Flow', pad, pad);

  let y = pad + 52 + 24;
  steps.forEach(({ s }, i) => {
    // Number badge, coloured by outcome.
    const colour = s.outcome === 'pass' ? '#00A870' : s.outcome === 'fail' ? '#D93636' : '#3F55E0';
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(pad + 16, y + 14, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = font(16, 700);
    ctx.textAlign = 'center';
    ctx.fillText(String(i + 1), pad + 16, y + 5);
    ctx.textAlign = 'left';
    blocks[i]!.forEach((line, j) => {
      ctx.fillStyle = line.startsWith('⚠') ? '#D93636' : '#14141A';
      ctx.font = font(20, j === 0 ? 600 : 500);
      ctx.fillText(line, pad + 48, y + 2 + j * 28);
    });
    y += blocks[i]!.length * 28 + 16;
    const b = bitmaps[i]!;
    const w = Math.min(inner, b.width);
    ctx.save();
    ctx.shadowColor = 'rgba(20,20,26,0.12)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(pad, y, w, imgH[i]!);
    ctx.restore();
    ctx.drawImage(b, pad, y, w, imgH[i]!);
    y += imgH[i]! + 40;
  });
  bitmaps.forEach((b) => b.close());
  return canvas.convertToBlob({ type: 'image/png' });
}

// ── GIF: the flow as a looping slideshow (SPEC §7.5) ─────────────────────────
// One frame per step, all the same size so nothing jumps, each with a caption band.


const GIF_WIDTH = 960;
const GIF_MAX_IMAGE_HEIGHT = 600;
const BAND = 64;
const STEP_MS = 2000;
const LAST_MS = 3500;

export async function flowGif(flow: Flow, captures: Map<string, Capture>): Promise<Blob> {
  const steps = flow.steps.map((s, i) => ({ s, i, c: captures.get(s.captureId) })).filter((x) => x.c);
  const bitmaps = await Promise.all(steps.map((x) => renderStep(x.c!)));
  // Every frame gets the tallest step's height (capped), so the animation doesn't jump around.
  const fitH = (b: ImageBitmap) => Math.round(b.height * Math.min(1, GIF_WIDTH / b.width));
  const imageH = Math.min(GIF_MAX_IMAGE_HEIGHT, Math.max(...bitmaps.map(fitH)));
  const height = BAND + imageH;

  const canvas = new OffscreenCanvas(GIF_WIDTH, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const font = (size: number, weight = 500) => `${weight} ${size}px -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif`;
  const gif = GIFEncoder();

  steps.forEach(({ s, i }, k) => {
    ctx.fillStyle = '#F6F7FB';
    ctx.fillRect(0, 0, GIF_WIDTH, height);

    // Caption band: number badge coloured by outcome, then what happened, cut to one line.
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, GIF_WIDTH, BAND);
    ctx.fillStyle = '#E4E4EA';
    ctx.fillRect(0, BAND - 1, GIF_WIDTH, 1);
    ctx.fillStyle = s.outcome === 'pass' ? '#00A870' : s.outcome === 'fail' ? '#D93636' : '#3F55E0';
    ctx.beginPath();
    ctx.arc(36, BAND / 2, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = font(15, 700);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), 36, BAND / 2 + 1);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#14141A';
    ctx.font = font(18, 600);
    let text = plain(stepText(s, i));
    if (s.outcome === 'fail' && s.hint) text += ` — ${s.hint}`;
    const max = GIF_WIDTH - 72 - 24;
    if (ctx.measureText(text).width > max) {
      while (text.length > 1 && ctx.measureText(`${text}…`).width > max) text = text.slice(0, -1);
      text = `${text.trimEnd()}…`;
    }
    ctx.fillText(text, 64, BAND / 2 + 1);

    // The screenshot, fitted and centred under the band.
    const b = bitmaps[k]!;
    const scale = Math.min(GIF_WIDTH / b.width, imageH / b.height, 1);
    const w = Math.round(b.width * scale);
    const h = Math.round(b.height * scale);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(b, Math.round((GIF_WIDTH - w) / 2), BAND, w, h);

    const { data } = ctx.getImageData(0, 0, GIF_WIDTH, height);
    const palette = quantize(data, 256);
    gif.writeFrame(applyPalette(data, palette), GIF_WIDTH, height, { palette, delay: k === steps.length - 1 ? LAST_MS : STEP_MS, repeat: 0 });
  });
  bitmaps.forEach((b) => b.close());
  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}
