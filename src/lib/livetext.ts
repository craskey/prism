// Live Text: select and copy words inside a screenshot, like text in a document.
// OCR stores each word's box in image pixels, grouped into lines in reading order.

export type OcrWord = { t: string; x0: number; y0: number; x1: number; y1: number };
export type OcrLines = OcrWord[][];

type Bbox = { x0: number; y0: number; x1: number; y1: number };
type TessBlock = { paragraphs: { lines: { words: { text: string; confidence: number; bbox: Bbox }[] }[] }[] };

const MIN_CONFIDENCE = 30; // below this Tesseract is mostly guessing at noise

export function linesFromBlocks(blocks: TessBlock[] | null | undefined): OcrLines {
  const lines: OcrLines = [];
  for (const b of blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines) {
        const words = l.words
          .filter((w) => w.text.trim() && w.confidence >= MIN_CONFIDENCE)
          .map((w) => ({ t: w.text.trim(), x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 }));
        if (words.length) lines.push(words);
      }
  return lines;
}

export type Flat = (OcrWord & { line: number })[];

export const flatten = (lines: OcrLines): Flat => lines.flatMap((ws, line) => ws.map((w) => ({ ...w, line })));

const dist = (w: OcrWord, x: number, y: number) => Math.hypot(Math.max(w.x0 - x, 0, x - w.x1), Math.max(w.y0 - y, 0, y - w.y1));

// A word under the point, or within `tol` of it. -1 when the point isn't on text.
export function wordAt(flat: Flat, x: number, y: number, tol: number): number {
  let best = -1;
  let bestD = tol;
  flat.forEach((w, i) => {
    const d = dist(w, x, y);
    if (d <= bestD) (best = i), (bestD = d);
  });
  return best;
}

// While dragging, the selection end follows the nearest word anywhere.
export function nearestWord(flat: Flat, x: number, y: number): number {
  return wordAt(flat, x, y, Infinity);
}

const range = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)] as const;

export function selectionText(flat: Flat, a: number, b: number): string {
  const [i, j] = range(a, b);
  let out = '';
  for (let k = i; k <= j; k++) {
    const w = flat[k]!;
    if (k > i) out += w.line === flat[k - 1]!.line ? ' ' : '\n';
    out += w.t;
  }
  return out;
}

// One highlight box per line of the selection, like a text selection in a document.
export function selectionBoxes(flat: Flat, a: number, b: number) {
  const [i, j] = range(a, b);
  const boxes: { x: number; y: number; width: number; height: number }[] = [];
  let cur: Bbox | null = null;
  let line = -1;
  for (let k = i; k <= j; k++) {
    const w = flat[k]!;
    if (w.line !== line && cur) boxes.push({ x: cur.x0, y: cur.y0, width: cur.x1 - cur.x0, height: cur.y1 - cur.y0 });
    if (w.line !== line) {
      cur = { ...w };
      line = w.line;
    } else {
      cur = { x0: Math.min(cur!.x0, w.x0), y0: Math.min(cur!.y0, w.y0), x1: Math.max(cur!.x1, w.x1), y1: Math.max(cur!.y1, w.y1) };
    }
  }
  if (cur) boxes.push({ x: cur.x0, y: cur.y0, width: cur.x1 - cur.x0, height: cur.y1 - cur.y0 });
  return boxes;
}

// Words under a blur or **** mask stay hidden from Live Text too, or "Copy text" would leak them.
export function hideBlurred(lines: OcrLines, layers: readonly unknown[] = []): OcrLines {
  // Edited text ('retext') covers the words it replaced, so they're gone from Live Text too.
  const blurs = (layers as { type: string; box?: { x: number; y: number; width: number; height: number } }[]).filter((l) => (l.type === 'blur' || l.type === 'mask' || l.type === 'paint' || l.type === 'retext') && l.box).map((l) => l.box!);
  if (!blurs.length) return lines;
  const covered = (w: OcrWord) => {
    const cx = (w.x0 + w.x1) / 2;
    const cy = (w.y0 + w.y1) / 2;
    return blurs.some((b) => cx >= b.x && cx <= b.x + b.width && cy >= b.y && cy <= b.y + b.height);
  };
  return lines.map((ws) => ws.filter((w) => !covered(w))).filter((ws) => ws.length);
}

export const allText = (lines: OcrLines) => lines.map((ws) => ws.map((w) => w.t).join(' ')).join('\n');
