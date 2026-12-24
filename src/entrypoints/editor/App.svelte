<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import { displayTitle, fileName, getCapture, latestCapture, makeThumb, saveEdit, setTitle, type Capture } from '@/lib/captures';
  import { saveImage } from '@/lib/download';
  import { forClipboard, getPrefs, setPrefs } from '@/lib/prefs';
  import DevPanel from '@/editor/DevPanel.svelte';
  import { allText, flatten, hideBlurred, nearestWord, selectionBoxes, selectionText, wordAt, type OcrLines } from '@/lib/livetext';
  import { AUTO_BLUR, type Sensitive } from '@/lib/redact';
  import { PAINTS, getMaskPaint, isCovered, maskLayer, paintLayer, reblur, setMaskPaint } from '@/lib/redact-apply';
  import {
    COLORS,
    FRAMES,
    MARKERS,
    frameCss,
    frameMetrics,
    type Frame,
    bounds,
    exportPng,
    fitTextOnLine,
    hitTest,
    layersSvg,
    moved,
    normBox,
    layoutRetext,
    RETEXT_FONT,
    type RetextTail,
    uid,
    type Box,
    type Doc,
    type Layer,
    type Pt,
  } from '@/editor/doc';
  import { sampleColors } from '@/lib/mask';

  type Tool = 'select' | 'arrow' | 'box' | 'highlight' | 'spotlight' | 'text' | 'retext' | 'redact' | 'mask' | 'step' | 'pen' | 'crop';

  const TOOLS: { id: Tool; key: string; label: string; icon: string }[] = [
    { id: 'select', key: 'V', label: 'Select', icon: '<path d="M4 3l9 4.2-3.8 1.3L7.9 12.3z" fill="currentColor"/>' },
    { id: 'arrow', key: 'A', label: 'Arrow', icon: '<path d="M3 13L13 3M6.5 3H13v6.5"/>' },
    { id: 'box', key: 'B', label: 'Box', icon: '<rect x="2.5" y="3.5" width="11" height="9" rx="1.5"/>' },
    { id: 'highlight', key: 'H', label: 'Highlighter', icon: '<path d="M9.5 2.5l4 4-6 6H3.5v-4z"/><path d="M2 14.5h12" stroke-opacity=".55"/>' },
    { id: 'spotlight', key: 'S', label: 'Spotlight', icon: '<rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="currentColor" fill-opacity=".28" stroke="none"/><rect x="5" y="5" width="6" height="6" rx="1"/>' },
    { id: 'text', key: 'T', label: 'Text', icon: '<path d="M3 4V3h10v1M8 3v10M6 13h4"/>' },
    { id: 'retext', key: 'W', label: 'Edit text in image', icon: '<path d="M1.5 5V4h7v1M5 4v8M3.5 12h3"/><path d="M12.5 3v10M11 3h3M11 13h3"/>' },
    { id: 'redact', key: 'X', label: 'Redact (****)', icon: '<rect x="1.5" y="4" width="13" height="8" rx="1.5"/><path d="M4.5 7l1 1m0-1l-1 1M7.5 7l1 1m0-1l-1 1M10.5 7l1 1m0-1l-1 1" stroke-width="1.2"/>' },
    { id: 'mask', key: 'M', label: 'Mask (solid)', icon: '<rect x="2" y="4" width="12" height="8" rx="1.5" fill="currentColor"/>' },
    { id: 'step', key: 'N', label: 'Step number', icon: '<circle cx="8" cy="8" r="5.5"/><path d="M7 6.2l1.3-.9V11"/>' },
    { id: 'pen', key: 'P', label: 'Pen', icon: '<path d="M3 13c2-1 2.5-4 5-5.5S12 6 13 3"/>' },
    { id: 'crop', key: 'C', label: 'Crop', icon: '<path d="M4.5 1.5v10h10M1.5 4.5h10v10"/>' },
  ];
  const SIZES = ['S', 'M', 'L'] as const;

  let capture = $state<Capture | null>(null);
  let img: ImageBitmap | null = null;
  let imgUrl = $state('');
  let missing = $state(false);

  let doc = $state<Doc>({ layers: [], crop: null });
  let undoStack: string[] = [];
  let redoStack: string[] = [];
  let canUndo = $state(false);
  let canRedo = $state(false);

  let tool = $state<Tool>('select');
  let color = $state(COLORS[0]!);
  let marker = $state(MARKERS[0]!); // highlighter ink, separate from the pen colour
  let paint = $state(PAINTS[0]!); // Mask tool colour, remembered
  void getMaskPaint().then((p) => (paint = p));

  // The editor opens the way you left it: same tool, colour, size and marker ink.
  let prefsLoaded = false;
  void getPrefs().then(({ editor: e }) => {
    if (e) {
      if (TOOLS.some((t) => t.id === e.tool) && e.tool !== 'crop') tool = e.tool as Tool;
      if (COLORS.includes(e.color)) color = e.color;
      if (e.sizeIndex >= 0 && e.sizeIndex < 3) sizeIndex = e.sizeIndex;
      if (MARKERS.includes(e.marker)) marker = e.marker;
    }
    prefsLoaded = true;
  });
  $effect(() => {
    const next = { tool, color, sizeIndex, marker };
    if (prefsLoaded) void setPrefs({ editor: next });
  });
  let sizeIndex = $state(1);
  let selectedId = $state<string | null>(null);

  let draft = $state<Layer | null>(null);
  let cropDraft = $state<Box | null>(null);
  let editing = $state<{ id: string | null; at: Pt; text: string } | null>(null);

  let svg = $state<SVGSVGElement>();
  let wrapW = $state(0);
  let wrapH = $state(0);
  let zoom = $state(1);
  let toast = $state('');

  // Image pixels per CSS pixel at capture time; older captures fall back to the page's ratio.
  const dpr = $derived(capture?.scale ?? capture?.env.dpr ?? 1);
  const unit = $derived(dpr); // image pixels per CSS pixel at capture time
  const stroke = $derived([2, 4, 7][sizeIndex]! * unit);
  const textSize = $derived([14, 18, 26][sizeIndex]! * unit);
  const stepR = $derived([11, 14, 18][sizeIndex]! * unit);

  const full = $derived<Box>(capture ? { x: 0, y: 0, width: capture.width, height: capture.height } : { x: 0, y: 0, width: 1, height: 1 });
  const view = $derived<Box>(tool === 'crop' ? full : (doc.crop ?? full));
  // With a frame on, the preview shows it, so fit the framed size.
  const framePad = $derived(doc.frame && tool !== 'crop' ? frameMetrics(view.width, view.height).pad : 0);
  const fit = $derived(Math.min(1, (wrapW - 64) / ((view.width + framePad * 2) / dpr), (wrapH - 64) / ((view.height + framePad * 2) / dpr)));
  const cssW = $derived(Math.max(1, (view.width / dpr) * fit * zoom));
  const cssH = $derived(Math.max(1, (view.height / dpr) * fit * zoom));
  const px = $derived(view.width / cssW); // image pixels per screen pixel, for handle sizes

  const selected = $derived(doc.layers.find((l) => l.id === selectedId) ?? null);
  const rendered = $derived(
    layersSvg(draft ? [...doc.layers.filter((l) => l.id !== editing?.id), draft] : doc.layers.filter((l) => l.id !== editing?.id), full),
  );

  // ── history ────────────────────────────────────────────────────────────────

  const snap = () => JSON.stringify($state.snapshot(doc));
  let persistTimer: ReturnType<typeof setTimeout> | undefined;

  function commit(next: Doc) {
    undoStack.push(snap());
    redoStack = [];
    doc = next;
    afterChange();
  }

  function afterChange() {
    canUndo = undoStack.length > 0;
    canRedo = redoStack.length > 0;
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persistNow, 300);
  }

  // Save edits, and refresh the Library thumbnail so the grid shows what you see here.
  async function persistNow() {
    clearTimeout(persistTimer);
    const id = capture?.id;
    if (!id || !img) return;
    const d = $state.snapshot(doc) as Doc;
    await saveEdit(id, d, await makeThumb(await exportPng(img, d)));
  }

  // Edits save as you go, so leaving needs no Save. Discard puts the screenshot back as it was when
  // this editor opened (secrets Prism hid stay hidden), and is itself undoable.
  let opened = $state('');
  const changed = $derived(!!opened && JSON.stringify(doc) !== opened);

  function discard() {
    if (!changed) return;
    commit(JSON.parse(opened));
    selectedId = null;
    tool = 'select';
    flash('Changes discarded. ⌘Z brings them back.');
  }

  // Done: back to where you came from (the page you captured, or the Library), edits kept.
  async function done() {
    await persistNow();
    await browser.runtime.sendMessage({ to: 'bg', type: 'leave-page' });
  }

  function undo() {
    const prev = undoStack.pop();
    if (!prev) return;
    redoStack.push(snap());
    doc = JSON.parse(prev);
    selectedId = null;
    afterChange();
  }

  function redo() {
    const next = redoStack.pop();
    if (!next) return;
    undoStack.push(snap());
    doc = JSON.parse(next);
    selectedId = null;
    afterChange();
  }

  const replaceLayer = (l: Layer) => commit({ ...doc, layers: doc.layers.map((x) => (x.id === l.id ? l : x)) });

  // ── pointer ────────────────────────────────────────────────────────────────

  function toImage(e: PointerEvent | MouseEvent): Pt {
    const p = svg!.createSVGPoint();
    p.x = e.clientX;
    p.y = e.clientY;
    const r = p.matrixTransform(svg!.getScreenCTM()!.inverse());
    return { x: r.x, y: r.y };
  }

  const clampBox = (b: Box): Box => {
    const x = Math.max(0, b.x);
    const y = Math.max(0, b.y);
    return { x, y, width: Math.min(full.width, b.x + b.width) - x, height: Math.min(full.height, b.y + b.height) - y };
  };

  type Gesture =
    | { kind: 'draw'; start: Pt }
    | { kind: 'move'; start: Pt; original: Layer; moved: boolean }
    | { kind: 'handle'; which: 'a' | 'b' | 'br'; original: Layer }
    | { kind: 'text' }
    | { kind: 'retext' }
    | null;
  let gesture: Gesture = null;

  // ── Live Text: drag over words in the image to select them ─────────────────

  let ocrLines = $state<OcrLines | null>(null);
  // Words under a blur are left out, so Live Text can't copy what a blur hides.
  const words = $derived(ocrLines ? flatten(hideBlurred(ocrLines, doc.layers)) : []);

  // ── Privacy: what Prism found at capture time ──────────────────────────────

  const sensitive = $derived<Sensitive[]>(capture?.sensitive ?? []);
  const pending = $derived(sensitive.filter((x) => !isCovered(x.box, doc.layers)));
  const pendingSecrets = $derived(pending.filter((x) => AUTO_BLUR.includes(x.kind)));
  const pendingPersonal = $derived(pending.filter((x) => !AUTO_BLUR.includes(x.kind)));
  const hiddenCount = $derived(sensitive.length - pending.length);
  let gate = $state<null | 'copy' | 'save'>(null);

  const NOUN: Record<string, [string, string]> = { email: ['email', 'emails'], phone: ['phone number', 'phone numbers'], secret: ['secret', 'secrets'], card: ['card number', 'card numbers'] };
  function describe(items: Sensitive[]) {
    const counts = new Map<string, number>();
    for (const x of items) counts.set(x.kind, (counts.get(x.kind) ?? 0) + 1);
    return [...counts].map(([k, n]) => `${n} ${NOUN[k]![n === 1 ? 0 : 1]}`).join(' · ');
  }

  // Prism always hides as "****" (Redact); the Mask tool is for covering things by hand.
  function hideItems(items: Sensitive[]) {
    if (!img || !items.length) return;
    commit({ ...doc, layers: [...doc.layers, ...items.map((x) => maskLayer(img!, x.box))] });
  }

  // A redaction is re-made from the original pixels wherever it ends up: a blur carrying its old
  // patch would show the real content where it used to be, and **** picks up the new colours.
  async function rehide(l: Layer): Promise<Layer> {
    if (l.type === 'blur') return { ...(await reblur(img!, l.box)), id: l.id };
    if (l.type === 'mask') return { ...maskLayer(img!, l.box), id: l.id };
    return l;
  }

  // Picking a paint also recolours a selected mask.
  function pickPaint(c: string) {
    paint = c;
    void setMaskPaint(c);
    if (selected?.type === 'paint') replaceLayer({ ...selected, color: c });
  }
  let textSel = $state<{ a: number; b: number } | null>(null);
  let overText = $state(false);
  const textBoxes = $derived(textSel ? selectionBoxes(words, textSel.a, textSel.b) : []);

  // ── Edit text: change words in the image ───────────────────────────────────
  // Pick words Prism read (click one, or drag across a few on one line), type; the old words are
  // covered with their own background and the new ones drawn at the same size, weight and colour.

  type Retexting = { id: string | null; orig: Box; original: string; text: string; x: number; baseline: number; size: number; weight: number; bg: string; fg: string; tail?: RetextTail };
  let retexting = $state<Retexting | null>(null);
  let hoverWord = $state(-1);
  // Widths come from SVG text, laid out exactly as the edit is drawn (canvas text lays out a few
  // percent differently); heights from canvas, which reports the letters' real extent.
  const measureCtx = document.createElement('canvas').getContext('2d')!;
  const measureSvg = (() => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden');
    s.setAttribute('aria-hidden', 'true');
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('font-family', RETEXT_FONT);
    t.setAttribute('xml:space', 'preserve');
    s.append(t);
    document.body.append(s);
    return t;
  })();
  function measure(text: string, weight: number, size: number) {
    measureCtx.font = `${weight} ${size}px ${RETEXT_FONT}`;
    const m = measureCtx.measureText(text || ' ');
    measureSvg.setAttribute('font-size', String(size));
    measureSvg.setAttribute('font-weight', String(weight));
    measureSvg.textContent = text || ' ';
    return { width: measureSvg.getComputedTextLength(), ascent: m.actualBoundingBoxAscent, descent: m.actualBoundingBoxDescent };
  }

  // Nearest word to the point on the same line as `a` (an edit stays on one line).
  function sameLineWord(a: number, p: Pt) {
    const line = words[a]!.line;
    let best = a;
    let bestD = Infinity;
    words.forEach((w, i) => {
      if (w.line !== line) return;
      const d = Math.abs((w.x0 + w.x1) / 2 - p.x);
      if (d < bestD) (best = i), (bestD = d);
    });
    return best;
  }

  function openRetext(a: number, b: number) {
    const [i, j] = [Math.min(a, b), Math.max(a, b)];
    const ws = words.slice(i, j + 1);
    const orig: Box = { x: Math.min(...ws.map((w) => w.x0)), y: Math.min(...ws.map((w) => w.y0)), width: 0, height: 0 };
    orig.width = Math.max(...ws.map((w) => w.x1)) - orig.x;
    orig.height = Math.max(...ws.map((w) => w.y1)) - orig.y;
    const original = ws.map((w) => w.t).join(' ');
    const lineWords = words.filter((w) => w.line === words[i]!.line);
    const lineBox: Box = { x: lineWords[0]!.x0, y: Math.min(...lineWords.map((w) => w.y0)), width: lineWords.at(-1)!.x1 - lineWords[0]!.x0, height: Math.max(...lineWords.map((w) => w.y1)) - Math.min(...lineWords.map((w) => w.y0)) };
    const fit = fitTextOnLine(orig, original, { box: lineBox, text: lineWords.map((w) => w.t).join(' ') }, measure);
    const c = sampleColors(img!, orig);
    // The rest of the line, in case the new words are shorter or longer and it has to move.
    const rest = words.filter((w, k) => k > j && w.line === words[j]!.line);
    const tail: RetextTail | undefined = rest.length
      ? {
          text: rest.map((w) => w.t).join(' '),
          gap: rest[0]!.x0 - (orig.x + orig.width),
          orig: { x: rest[0]!.x0, y: Math.min(...rest.map((w) => w.y0)), width: Math.max(...rest.map((w) => w.x1)) - rest[0]!.x0, height: Math.max(...rest.map((w) => w.y1)) - Math.min(...rest.map((w) => w.y0)) },
        }
      : undefined;
    textSel = null;
    retexting = { id: null, orig, original, text: original, x: orig.x, ...fit, bg: c.bg, fg: c.fg, ...(tail && { tail }) };
  }

  function startRetext(l: Extract<Layer, { type: 'retext' }>) {
    selectedId = l.id;
    retexting = { id: l.id, orig: l.orig, original: l.text, text: l.text, x: l.x, baseline: l.baseline, size: l.size, weight: l.weight, bg: l.bg, fg: l.color, ...(l.tail && { tail: l.tail }) };
  }

  function commitRetext(keep: boolean) {
    const r = retexting;
    retexting = null;
    if (!r || !keep) return;
    const text = r.text.replace(/\s+/g, ' ').trim();
    if (!r.id && text === r.original) return; // nothing changed
    const base = { orig: r.orig, text, x: r.x, baseline: r.baseline, size: r.size, weight: r.weight, ...(r.tail && { tail: r.tail }) };
    const layer: Layer = { id: r.id ?? uid(), type: 'retext', ...base, ...layoutRetext(base, measure), bg: r.bg, color: r.fg, stroke: 0 };
    if (r.id) return replaceLayer(layer);
    commit({ ...doc, layers: [...doc.layers, layer] });
  }

  // If Prism guessed the weight wrong, one click fixes it (the cover follows the new width).
  function setRetextWeight(weight: number) {
    if (selected?.type !== 'retext') return;
    const l = $state.snapshot(selected) as Extract<Layer, { type: 'retext' }>;
    replaceLayer({ ...l, weight, ...layoutRetext({ ...l, weight }, measure) });
  }

  // The inline box sits on the words and looks like the result: same size, weight, colours.
  function retextStyle(r: Retexting) {
    if (!svg) return '';
    const m = svg.getScreenCTM()!;
    const wrap = svg.parentElement!.getBoundingClientRect();
    const at = (x: number, y: number) => {
      const p = svg!.createSVGPoint();
      p.x = x;
      p.y = y;
      return p.matrixTransform(m);
    };
    const met = measure(r.text, r.weight, r.size);
    const top = at(r.x, r.baseline - met.ascent - r.size * 0.15);
    const font = r.size / px;
    const width = Math.max(r.orig.width, met.width) / px + font * 0.8;
    return `left:${top.x - wrap.left - 3}px;top:${top.y - wrap.top - 3}px;width:${width}px;font:${r.weight} ${font}px/${1.3} ${RETEXT_FONT};color:${r.fg};background:${r.bg}`;
  }

  async function loadText(id: string) {
    const r = (await browser.runtime.sendMessage({ to: 'bg', type: 'ocr-now', id })) as { lines?: OcrLines } | undefined;
    ocrLines = r?.lines ?? [];
  }

  async function copyText(all = false) {
    const text = !all && textSel ? selectionText(words, textSel.a, textSel.b) : ocrLines ? allText(ocrLines) : '';
    if (!text) return flash(ocrLines ? 'No text found in this capture.' : 'Still reading text…');
    await navigator.clipboard.writeText(text);
    flash(all || !textSel ? 'All text copied.' : 'Text copied.');
  }

  function handleAt(l: Layer, p: Pt): 'a' | 'b' | 'br' | null {
    const r = 7 * px;
    if (l.type === 'arrow') {
      if (Math.hypot(p.x - l.a.x, p.y - l.a.y) <= r) return 'a';
      if (Math.hypot(p.x - l.b.x, p.y - l.b.y) <= r) return 'b';
    }
    if ('box' in l) {
      if (Math.hypot(p.x - (l.box.x + l.box.width), p.y - (l.box.y + l.box.height)) <= r) return 'br';
    }
    return null;
  }

  function onDown(e: PointerEvent) {
    if (e.button !== 0 || editing || retexting) return;
    const p = toImage(e);
    if (tool === 'retext') {
      e.preventDefault();
      const hit = hitTest(doc.layers, p, 4 * px);
      if (hit?.type === 'retext') return startRetext(hit);
      if (!ocrLines) return flash('Still reading the text in this capture…');
      const w = wordAt(words, p.x, p.y, 3 * px);
      if (w < 0) return flash('Click a word to change it, or drag across a few words on one line.');
      svg!.setPointerCapture(e.pointerId);
      textSel = { a: w, b: w };
      gesture = { kind: 'retext' };
      return;
    }
    if (tool === 'text') {
      // Keep focus where it is; the click would otherwise blur the text box that's about to open.
      e.preventDefault();
      const hit = hitTest(doc.layers, p, 4 * px);
      if (hit?.type === 'text') return startEditing(hit);
      editing = { id: null, at: p, text: '' };
      return;
    }
    svg!.setPointerCapture(e.pointerId);
    if (tool === 'select') {
      const h = selected && handleAt(selected, p);
      if (selected && h) {
        gesture = { kind: 'handle', which: h, original: $state.snapshot(selected) as Layer };
        return;
      }
      const hit = hitTest(doc.layers, p, 6 * px);
      selectedId = hit?.id ?? null;
      if (hit) {
        textSel = null;
        gesture = { kind: 'move', start: p, original: $state.snapshot(hit) as Layer, moved: false };
        return;
      }
      // Not on an annotation: on a word, start a text selection; elsewhere, clear it.
      const w = wordAt(words, p.x, p.y, 3 * px);
      textSel = w >= 0 ? { a: w, b: w } : null;
      if (w >= 0) gesture = { kind: 'text' };
      return;
    }
    if (tool === 'step') {
      commit({ ...doc, layers: [...doc.layers, { id: uid(), type: 'step', at: p, r: stepR, color, stroke: 0 }] });
      return;
    }
    gesture = { kind: 'draw', start: p };
    if (tool === 'crop') cropDraft = { x: p.x, y: p.y, width: 0, height: 0 };
    if (tool === 'pen') draft = { id: uid(), type: 'pen', points: [p], color, stroke };
  }

  function onMove(e: PointerEvent) {
    if (!gesture) {
      if (tool === 'select' && words.length) {
        const p = toImage(e);
        overText = !hitTest(doc.layers, p, 6 * px) && wordAt(words, p.x, p.y, 3 * px) >= 0;
      }
      if (tool === 'retext' && !retexting) {
        const p = toImage(e);
        hoverWord = hitTest(doc.layers, p, 4 * px)?.type === 'retext' ? -1 : wordAt(words, p.x, p.y, 3 * px);
      }
      return;
    }
    const p = toImage(e);
    if (gesture.kind === 'text') {
      textSel = { a: textSel!.a, b: nearestWord(words, p.x, p.y) };
      return;
    }
    if (gesture.kind === 'retext') {
      textSel = { a: textSel!.a, b: sameLineWord(textSel!.a, p) };
      return;
    }
    if (gesture.kind === 'move') {
      const dx = p.x - gesture.start.x;
      const dy = p.y - gesture.start.y;
      gesture.moved ||= Math.hypot(dx, dy) > 2 * px;
      const m = moved(gesture.original, dx, dy);
      doc.layers = doc.layers.map((l) => (l.id === m.id ? m : l));
      return;
    }
    if (gesture.kind === 'handle') {
      const o = gesture.original;
      const next: Layer =
        o.type === 'arrow' ? { ...o, [gesture.which]: p } : 'box' in o ? { ...o, box: normBox({ x: o.box.x, y: o.box.y }, p) } : o;
      doc.layers = doc.layers.map((l) => (l.id === next.id ? next : l));
      return;
    }
    const s = gesture.start;
    if (tool === 'arrow') draft = { id: draft?.id ?? uid(), type: 'arrow', a: s, b: p, color, stroke };
    if (tool === 'box') draft = { id: draft?.id ?? uid(), type: 'box', box: normBox(s, p), color, stroke };
    if (tool === 'highlight') draft = { id: draft?.id ?? uid(), type: 'highlight', box: normBox(s, p), color: marker, stroke: 0 };
    if (tool === 'spotlight') draft = { id: draft?.id ?? uid(), type: 'spotlight', box: clampBox(normBox(s, p)), color: '', stroke: 0 };
    if (tool === 'redact') draft = { id: draft?.id ?? uid(), type: 'box', box: normBox(s, p), color: '#6B8AFF', stroke: 1.5 * px };
    if (tool === 'mask') draft = { id: draft?.id ?? uid(), type: 'paint', box: normBox(s, p), color: paint, stroke: 0 };
    if (tool === 'pen' && draft?.type === 'pen') draft = { ...draft, points: [...draft.points, p] };
    if (tool === 'crop') cropDraft = clampBox(normBox(s, p));
  }

  async function onUp() {
    const g = gesture;
    gesture = null;
    if (g?.kind === 'retext' && textSel) {
      hoverWord = -1;
      return openRetext(textSel.a, textSel.b);
    }
    if (!g || g.kind === 'text') return;
    if (g.kind === 'move' || g.kind === 'handle') {
      const now = doc.layers.find((l) => l.id === g.original.id)!;
      if (g.kind === 'move' && !g.moved) return;
      // A blur is re-made from the original pixels wherever it ends up; carrying the old patch along
      // would show the real content where the blur used to be.
      const final = await rehide(now);
      doc.layers = doc.layers.map((l) => (l.id === final.id ? (g.original as Layer) : l));
      replaceLayer(final);
      return;
    }
    const d = draft;
    draft = null;
    if (tool === 'crop') return; // applied with Enter or the Apply button
    if (!d) return;
    const tiny = 4 * px;
    if (d.type === 'arrow' && Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) < tiny * 2) return;
    if ((d.type === 'box' || d.type === 'highlight' || d.type === 'spotlight') && (d.box.width < tiny || d.box.height < tiny)) return;
    if (d.type === 'pen' && d.points.length < 2) return;
    if (tool === 'redact' && d.type === 'box') {
      commit({ ...doc, layers: [...doc.layers, maskLayer(img!, d.box)] });
      return;
    }
    if (d.type === 'paint') {
      if (d.box.width < tiny || d.box.height < tiny) return;
      commit({ ...doc, layers: [...doc.layers, paintLayer(img!, d.box, paint)] });
      return;
    }
    commit({ ...doc, layers: [...doc.layers, d] });
  }

  // ── text ───────────────────────────────────────────────────────────────────

  function startEditing(l: Extract<Layer, { type: 'text' }>) {
    selectedId = l.id;
    color = l.color;
    editing = { id: l.id, at: l.at, text: l.text };
  }

  function commitText() {
    const e = editing;
    editing = null;
    if (!e) return;
    const text = e.text.replace(/\s+$/, '');
    const existing = e.id ? doc.layers.find((l) => l.id === e.id) : null;
    if (!text) {
      if (existing) commit({ ...doc, layers: doc.layers.filter((l) => l.id !== existing.id) });
      return;
    }
    if (existing?.type === 'text') return replaceLayer({ ...existing, text });
    const l: Layer = { id: uid(), type: 'text', at: e.at, text, size: textSize, color, stroke: 0 };
    commit({ ...doc, layers: [...doc.layers, l] });
    selectedId = l.id;
  }

  function editorStyle(e: NonNullable<typeof editing>) {
    if (!svg) return '';
    const m = svg.getScreenCTM()!;
    const wrap = svg.parentElement!.getBoundingClientRect();
    const p = svg.createSVGPoint();
    p.x = e.at.x;
    p.y = e.at.y;
    const s = p.matrixTransform(m);
    const layer = e.id ? doc.layers.find((l) => l.id === e.id) : null;
    const size = (layer?.type === 'text' ? layer.size : textSize) / px;
    return `left:${s.x - wrap.left}px;top:${s.y - wrap.top}px;font-size:${size}px;color:${color}`;
  }

  // ── crop ───────────────────────────────────────────────────────────────────

  function applyCrop() {
    if (cropDraft && cropDraft.width > 8 * px && cropDraft.height > 8 * px) commit({ ...doc, crop: cropDraft });
    cropDraft = null;
    tool = 'select';
  }

  function setFrame(f: Frame | null) {
    if ((doc.frame ?? null) !== f) commit({ ...doc, frame: f });
  }

  function resetCrop() {
    commit({ ...doc, crop: null });
  }

  // ── style changes apply to the selection too ───────────────────────────────

  function pickColor(c: string) {
    color = c;
    if (selected && !['blur', 'highlight', 'spotlight'].includes(selected.type)) replaceLayer({ ...selected, color: c } as Layer);
  }

  function pickMarker(c: string) {
    marker = c;
    if (selected?.type === 'highlight') replaceLayer({ ...selected, color: c });
  }

  const styleFor = $derived(selected?.type ?? tool);

  function pickSize(i: number) {
    sizeIndex = i;
    if (!selected) return;
    const s = [2, 4, 7][i]! * unit;
    if (selected.type === 'text') replaceLayer({ ...selected, size: [14, 18, 26][i]! * unit });
    else if (selected.type === 'step') replaceLayer({ ...selected, r: [11, 14, 18][i]! * unit });
    else if (!['blur', 'highlight', 'spotlight'].includes(selected.type)) replaceLayer({ ...selected, stroke: s } as Layer);
  }

  function deleteSelected() {
    if (!selected) return;
    commit({ ...doc, layers: doc.layers.filter((l) => l.id !== selected.id) });
    selectedId = null;
  }

  // ── output ─────────────────────────────────────────────────────────────────

  function flash(msg: string) {
    toast = msg;
    setTimeout(() => toast === msg && (toast = ''), 1600);
  }

  // The one interruption Prism allows (SPEC §4.3): a visible secret on its way out.
  async function copy(force = false) {
    if (!img) return;
    if (pendingSecrets.length && !force) return void (gate = 'copy');
    gate = null;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': exportPng(img, $state.snapshot(doc) as Doc).then((b) => forClipboard(b, dpr)) })]);
      flash('Copied. Paste anywhere.');
    } catch (e) {
      flash(`Not copied: ${String(e)}`);
    }
  }

  async function save(force = false) {
    if (!img || !capture) return;
    if (pendingSecrets.length && !force) return void (gate = 'save');
    gate = null;
    await saveImage(await exportPng(img, $state.snapshot(doc) as Doc), fileName(capture));
    flash(`Saved as “${fileName(capture)}”.`);
  }

  // ── name ───────────────────────────────────────────────────────────────────

  let renaming = $state(false);
  let nameDraft = $state('');

  function startRename() {
    if (!capture) return;
    nameDraft = displayTitle(capture);
    renaming = true;
  }

  async function finishRename(keep: boolean) {
    if (!renaming || !capture) return;
    renaming = false;
    if (!keep || nameDraft.trim() === displayTitle(capture)) return;
    await setTitle(capture.id, nameDraft);
    capture = { ...capture, title: nameDraft.trim() || undefined };
    document.title = `${displayTitle(capture)} · Prism`;
  }

  async function copyEnv() {
    if (!capture) return;
    const e = capture.env;
    await navigator.clipboard.writeText(`${e.browser} · ${e.os} · ${e.viewport.join('×')} @${e.dpr}x · ${capture.url} · ${new Date(capture.createdAt).toISOString()}`);
    flash('Environment copied.');
  }

  // ── keyboard ───────────────────────────────────────────────────────────────

  function onKey(e: KeyboardEvent) {
    if (retexting) return; // its box handles its own keys
    if (editing) {
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        commitText();
      }
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') return void (e.preventDefault(), e.shiftKey ? redo() : undo());
    if (mod && k === 'y') return void (e.preventDefault(), redo());
    if (mod && e.shiftKey && k === 'c') return void (e.preventDefault(), copyText(true));
    if (mod && k === 'c' && textSel) return void (e.preventDefault(), copyText());
    if (mod && k === 'c' && !getSelection()?.toString()) return void (e.preventDefault(), copy());
    if (mod && k === 'a' && words.length) return void (e.preventDefault(), (textSel = { a: 0, b: words.length - 1 }));
    if (mod && k === 's') return void (e.preventDefault(), save());
    if (mod && (k === '=' || k === '+')) return void (e.preventDefault(), (zoom = Math.min(8, zoom * 1.25)));
    if (mod && k === '-') return void (e.preventDefault(), (zoom = Math.max(0.1, zoom / 1.25)));
    if (mod && k === '0') return void (e.preventDefault(), (zoom = 1));
    if (mod) return;
    if (e.key === 'Escape' && devOpen) return void (devOpen = false);
    if (e.key === 'Escape') {
      if (textSel) textSel = null;
      else if (cropDraft) cropDraft = null;
      else if (selectedId) selectedId = null;
      else tool = 'select';
      return;
    }
    if (e.key === 'Enter' && tool === 'crop') return applyCrop();
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected) return void (e.preventDefault(), deleteSelected());
    if (e.key.startsWith('Arrow') && selected) {
      e.preventDefault();
      const d = (e.shiftKey ? 10 : 1) * unit;
      const [dx, dy] = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key] ?? [0, 0];
      const m = moved(selected, dx!, dy!);
      if (m.type === 'blur' || m.type === 'mask') return void rehide(m).then(replaceLayer);
      return replaceLayer(m);
    }
    const t = TOOLS.find((x) => x.key.toLowerCase() === k);
    if (t) {
      tool = t.id;
      if (t.id !== 'select') selectedId = null;
    }
  }

  // ── load ───────────────────────────────────────────────────────────────────

  onMount(() => {
    (async () => {
      const id = location.hash.slice(1);
      const c = (id ? await getCapture(id) : await latestCapture()) ?? null;
      if (!c) return void (missing = true);
      img = await createImageBitmap(c.blob);
      imgUrl = URL.createObjectURL(c.blob);
      doc = (c.edit as Doc | undefined) ?? { layers: [], crop: null };
      opened = JSON.stringify(doc);
      if (c.ocrLines) ocrLines = c.ocrLines;
      else void loadText(c.id);
      capture = c;
      document.title = `${displayTitle(c)} · Prism`;
    })();
  });

  // Focus after the click that opened the box has finished.
  function focusSoon(el: HTMLTextAreaElement) {
    requestAnimationFrame(() => el.focus());
  }

  const fmtTime = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  // Console + network kept with this capture (DevTools was open), shown in a drawer under the image.
  let devOpen = $state(false);
  const devLabel = $derived.by(() => {
    const c = capture?.dev?.counts;
    if (!c) return '';
    const bad = [c.errors && `${c.errors} error${c.errors === 1 ? '' : 's'}`, c.failed && `${c.failed} failed`].filter(Boolean).join(' · ');
    return bad || 'Console · Network';
  });
</script>

<svelte:window onkeydown={onKey} />

<div class="app" class:dev-open={devOpen && !!capture?.dev}>
  <header>
    <div class="title">
      <img src="/icon/32.png" alt="" width="20" height="20" />
      {#if capture}
        <div>
          {#if renaming}
            <!-- svelte-ignore a11y_autofocus -->
            <input
              class="rename"
              bind:value={nameDraft}
              autofocus
              aria-label="Name"
              onkeydown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') finishRename(true);
                if (e.key === 'Escape') finishRename(false);
              }}
              onblur={() => finishRename(true)}
            />
          {:else}
            <button class="name" onclick={startRename} title="Rename">{displayTitle(capture)}</button>
          {/if}
          <span class="muted">{capture.domain} · {fmtTime(capture.createdAt)}</span>
        </div>
      {/if}
    </div>
    <div class="actions">
      <button class="quiet" onclick={() => browser.runtime.sendMessage({ to: 'bg', type: 'open-library' })} title="Open Library">Library</button>
      {#if capture?.dev}
        <button class="quiet devbtn" class:bad={capture.dev.counts.errors || capture.dev.counts.failed} class:on={devOpen} onclick={() => (devOpen = !devOpen)} aria-expanded={devOpen} title="Console and network when this was captured">
          <svg viewBox="0 0 16 16"><path d="M2.5 4.5 6 8l-3.5 3.5M8 12h5.5" /></svg>
          {devLabel}
        </button>
      {/if}
      <span class="sep"></span>
      <button class="icon" onclick={undo} disabled={!canUndo} title="Undo (⌘Z)" aria-label="Undo">
        <svg viewBox="0 0 16 16"><path d="M5 4L2 7l3 3M2 7h8a4 4 0 0 1 0 8H7" /></svg>
      </button>
      <button class="icon" onclick={redo} disabled={!canRedo} title="Redo (⇧⌘Z)" aria-label="Redo">
        <svg viewBox="0 0 16 16"><path d="M11 4l3 3-3 3M14 7H6a4 4 0 0 0 0 8h3" /></svg>
      </button>
      <span class="sep"></span>
      <button class="quiet" onclick={() => save()} title="Save PNG (⌘S)">Save</button>
      <button class="primary" onclick={() => copy()} title="Copy image (⌘C)">Copy <kbd>⌘C</kbd></button>
      <span class="sep"></span>
      {#if changed}<button class="quiet" onclick={discard} title="Put the screenshot back as it was when you opened it">Discard changes</button>{/if}
      <button class="quiet" onclick={done} title="Close the editor and go back. Your edits are kept.">Done</button>
    </div>
  </header>

  <nav class="rail" aria-label="Tools">
    {#each TOOLS as t (t.id)}
      <button class:on={tool === t.id} onclick={() => ((tool = t.id), t.id !== 'select' && (selectedId = null))} title="{t.label} ({t.key})" aria-label={t.label}>
        <svg viewBox="0 0 16 16">{@html t.icon}</svg>
      </button>
    {/each}
  </nav>

  <main class="stage" bind:clientWidth={wrapW} bind:clientHeight={wrapH}>
    {#if missing}
      <p class="empty">This capture isn't here anymore.</p>
    {:else if capture}
      <div
        class="frame"
        class:on={!!framePad}
        style={framePad ? `padding:${(framePad / view.width) * cssW}px;background:${frameCss(doc.frame!)}` : ''}
      >
      <div
        class="canvas"
        style="width:{cssW}px;height:{cssH}px{framePad ? `;border-radius:${(frameMetrics(view.width, view.height).radius / view.width) * cssW}px` : ''}"
      >
        <svg
          bind:this={svg}
          class="tool-{tool}"
          class:over-text={tool === 'select' && overText}
          viewBox="{view.x} {view.y} {view.width} {view.height}"
          width={cssW}
          height={cssH}
          onpointerdown={onDown}
          onpointermove={onMove}
          onpointerup={onUp}
          ondblclick={(e) => {
            const hit = hitTest(doc.layers, toImage(e), 4 * px);
            if (hit?.type === 'text') startEditing(hit);
            if (hit?.type === 'retext') startRetext(hit);
          }}
          role="img"
          aria-label="Capture"
        >
          <image href={imgUrl} x="0" y="0" width={capture.width} height={capture.height} />
          <g>{@html rendered}</g>
          {#if !editing && tool !== 'crop'}
            {#each pending as x, i (i)}
              <rect class="ghost" class:secret={AUTO_BLUR.includes(x.kind)} x={x.box.x} y={x.box.y} width={x.box.width} height={x.box.height} rx={2 * px} stroke-width={1.5 * px} stroke-dasharray="{4 * px} {3 * px}"><title>{NOUN[x.kind]![0]}</title></rect>
            {/each}
          {/if}
          {#each textBoxes as b, i (i)}
            <rect class="text-sel" x={b.x - 2 * px} y={b.y - 2 * px} width={b.width + 4 * px} height={b.height + 4 * px} rx={2 * px} />
          {/each}
          {#if tool === 'retext' && hoverWord >= 0 && !textSel && !retexting}
            {@const w = words[hoverWord]!}
            <rect class="retext-hover" x={w.x0 - 3 * px} y={w.y0 - 3 * px} width={w.x1 - w.x0 + 6 * px} height={w.y1 - w.y0 + 6 * px} rx={3 * px} stroke-width={1.5 * px} />
          {/if}
          {#if selected && !editing}
            {@const b = bounds(selected)}
            <rect class="sel" x={b.x - 4 * px} y={b.y - 4 * px} width={b.width + 8 * px} height={b.height + 8 * px} stroke-width={1.5 * px} stroke-dasharray="{4 * px} {3 * px}" />
            {#if selected.type === 'arrow'}
              <circle class="handle" cx={selected.a.x} cy={selected.a.y} r={5 * px} stroke-width={1.5 * px} />
              <circle class="handle" cx={selected.b.x} cy={selected.b.y} r={5 * px} stroke-width={1.5 * px} />
            {:else if selected.type === 'box' || selected.type === 'blur'}
              <circle class="handle" cx={selected.box.x + selected.box.width} cy={selected.box.y + selected.box.height} r={5 * px} stroke-width={1.5 * px} />
            {/if}
          {/if}
          {#if tool === 'crop'}
            {@const c = cropDraft ?? doc.crop}
            {#if c}
              <path class="crop-dim" fill-rule="evenodd" d="M0 0H{full.width}V{full.height}H0Z M{c.x} {c.y}h{c.width}v{c.height}h{-c.width}Z" />
              <rect class="crop" x={c.x} y={c.y} width={c.width} height={c.height} stroke-width={1.5 * px} />
            {/if}
          {/if}
        </svg>
        {#if editing}
          <!-- svelte-ignore a11y_autofocus -->
          <textarea
            use:focusSoon
            class="text-edit"
            style={editorStyle(editing)}
            bind:value={editing.text}
            onblur={commitText}
            autofocus
            rows={Math.max(1, editing.text.split('\n').length)}
            placeholder="Type…"
          ></textarea>
        {/if}
        {#if retexting}
          <!-- svelte-ignore a11y_autofocus -->
          <input
            class="retext-edit"
            style={retextStyle(retexting)}
            bind:value={retexting.text}
            autofocus
            spellcheck="false"
            aria-label="New text"
            onkeydown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') commitRetext(true);
              if (e.key === 'Escape') commitRetext(false);
            }}
            onblur={() => commitRetext(true)}
          />
        {/if}
      </div>
      </div>
      {#if tool === 'crop'}
        <div class="crop-bar">
          <span class="muted">Drag to crop</span>
          <button class="quiet" onclick={() => ((cropDraft = null), (tool = 'select'))}>Cancel</button>
          <button class="primary" onclick={applyCrop} disabled={!cropDraft}>Apply <kbd>↵</kbd></button>
        </div>
      {/if}
      {#if zoom !== 1}<div class="zoom mono">{Math.round(zoom * 100)}%</div>{/if}
      {#if gate}
        <div class="gate" role="alertdialog" aria-label="Secret visible" transition:fly={{ y: 8, duration: 120 }}>
          <span><strong>This capture shows {describe(pendingSecrets)}.</strong> Hide it before it leaves?</span>
          <button class="quiet" onclick={() => (gate === 'copy' ? copy(true) : save(true))}>{gate === 'copy' ? 'Copy anyway' : 'Save anyway'}</button>
          <button
            class="primary"
            onclick={async () => {
              const then = gate;
              hideItems(pendingSecrets);
              await (then === 'copy' ? copy(true) : save(true));
            }}>Hide it</button
          >
        </div>
      {/if}
    {/if}
    {#if toast}<div class="toast" role="status" transition:fly={{ y: 8, duration: 120 }}>{toast}</div>{/if}
  </main>

  <aside class="panel">
    <section>
      <h2>Style</h2>
      {#if (selected ? styleFor === 'paint' : tool === 'mask')}
        <div class="swatches" role="radiogroup" aria-label="Mask color">
          {#each PAINTS as c (c)}
            <button class="swatch" class:on={paint === c} style="--c:{c}" onclick={() => pickPaint(c)} aria-label="Mask {c}" role="radio" aria-checked={paint === c}></button>
          {/each}
        </div>
        <p class="muted small hint">A solid block. Covers anything, including faces and images.</p>
      {:else if styleFor === 'redact' || styleFor === 'mask' || styleFor === 'blur'}
        <p class="muted small">Hides text as <span class="mono">****</span> in the area's own colors. Prism uses this when it hides secrets for you.</p>
      {:else if styleFor === 'spotlight'}
        <p class="muted small">Drag over what matters. Everything outside your spotlights is dimmed.</p>
      {:else if styleFor === 'retext'}
        {#if selected?.type === 'retext'}
          <div class="sizes" role="radiogroup" aria-label="Weight">
            {#each [[400, 'Regular'], [600, 'Semibold'], [700, 'Bold']] as [w, label] (w)}
              <button class:on={selected.weight === w} onclick={() => setRetextWeight(w as number)} role="radio" aria-checked={selected.weight === w}>{label}</button>
            {/each}
          </div>
          <p class="muted small hint">Double-click it to change the words again.</p>
        {:else}
          <p class="muted small">Click a word to change it, or drag across a few words on one line. <kbd>↵</kbd> applies, <kbd>Esc</kbd> cancels.</p>
          <p class="muted small hint">Same size, weight and colours as the original, in the system font.</p>
        {/if}
      {:else if styleFor === 'highlight'}
        <div class="swatches" role="radiogroup" aria-label="Marker color">
          {#each MARKERS as c (c)}
            <button class="swatch" class:on={marker === c} style="--c:{c}" onclick={() => pickMarker(c)} aria-label="Marker {c}" role="radio" aria-checked={marker === c}></button>
          {/each}
        </div>
        <p class="muted small hint">Drag over text like a marker pen. The text stays readable.</p>
      {:else}
        <div class="swatches" role="radiogroup" aria-label="Color">
          {#each COLORS as c (c)}
            <button class="swatch" class:on={color === c} style="--c:{c}" onclick={() => pickColor(c)} aria-label="Color {c}" role="radio" aria-checked={color === c}></button>
          {/each}
        </div>
        <div class="sizes" role="radiogroup" aria-label="Size">
          {#each SIZES as s, i (s)}
            <button class:on={sizeIndex === i} onclick={() => pickSize(i)} role="radio" aria-checked={sizeIndex === i}>{s}</button>
          {/each}
        </div>
      {/if}
      {#if selected}
        <button class="quiet wide" onclick={deleteSelected}>Delete selected <kbd>⌫</kbd></button>
      {/if}
      {#if doc.crop}
        <button class="quiet wide" onclick={resetCrop}>Reset crop</button>
      {/if}
    </section>

    <section>
      <h2>Frame</h2>
      <div class="frames" role="radiogroup" aria-label="Frame">
        <button class="frame-chip none" class:on={!doc.frame} onclick={() => setFrame(null)} role="radio" aria-checked={!doc.frame} aria-label="No frame" title="No frame"></button>
        {#each Object.keys(FRAMES) as f (f)}
          <button class="frame-chip" class:on={doc.frame === f} style="background:{frameCss(f as Frame)}" onclick={() => setFrame(f as Frame)} role="radio" aria-checked={doc.frame === f} aria-label="{f} frame" title="{f[0]!.toUpperCase()}{f.slice(1)}"></button>
        {/each}
      </div>
      <p class="muted small hint">Padding, background and a soft shadow, for screenshots you share.</p>
    </section>

    <section>
      <h2>Privacy</h2>
      {#if !sensitive.length}
        <p class="muted small">Nothing sensitive found when this was captured.</p>
      {:else}
        {#if hiddenCount}<p class="small ok">✓ {hiddenCount} hidden</p>{/if}
        {#if pendingSecrets.length}
          <p class="small warn">{describe(pendingSecrets)} visible</p>
          <button class="quiet wide" onclick={() => hideItems(pendingSecrets)}>Hide {pendingSecrets.length === 1 ? 'it' : `all ${pendingSecrets.length}`}</button>
        {/if}
        {#if pendingPersonal.length}
          <p class="small">{describe(pendingPersonal)} found</p>
          <button class="quiet wide" onclick={() => hideItems(pendingPersonal)}>Hide {pendingPersonal.length === 1 ? 'it' : `all ${pendingPersonal.length}`}</button>
        {/if}
        {#if pending.length}<p class="muted small hint">Dashed outlines show what Prism found.</p>{/if}
      {/if}
    </section>

    <section>
      <h2>Text in image</h2>
      {#if !ocrLines}
        <p class="muted small">Reading text…</p>
      {:else if !ocrLines.length}
        <p class="muted small">No text found in this capture.</p>
      {:else}
        <p class="muted small">Drag over words in the image to select them, then <kbd>⌘C</kbd>.</p>
        <button class="quiet wide" onclick={() => copyText(true)}>Copy all text <kbd>⇧⌘C</kbd></button>
      {/if}
    </section>

    {#if capture?.url}
      <section>
        <h2>Environment</h2>
        <dl class="env">
          <dt>Page</dt><dd><a href={capture.url} target="_blank" rel="noreferrer" title={capture.url}>{capture.url}</a></dd>
          <dt>Browser</dt><dd>{capture.env.browser}</dd>
          <dt>OS</dt><dd>{capture.env.os}</dd>
          <dt>Viewport</dt><dd class="mono">{capture.env.viewport.join(' × ')} @{capture.env.dpr}x</dd>
          <dt>Image</dt><dd class="mono">{capture.width} × {capture.height}</dd>
          <dt>Captured</dt><dd>{fmtTime(capture.createdAt)}</dd>
        </dl>
        <button class="quiet wide" onclick={copyEnv}>Copy environment</button>
      </section>
    {/if}

    <section class="keys">
      <h2>Shortcuts</h2>
      <dl>
        {#each [['⌘C', 'Copy image, or selected text'], ['⇧⌘C', 'Copy all text'], ['⌘S', 'Save'], ['⌘Z', 'Undo'], ['⇧⌘Z', 'Redo'], ['⌫', 'Delete selected'], ['← →', 'Nudge'], ['⌘ ±', 'Zoom']] as [k, v] (k)}
          <dt><kbd>{k}</kbd></dt>
          <dd>{v}</dd>
        {/each}
      </dl>
    </section>
  </aside>

  {#if devOpen && capture?.dev}
    <div class="devdrawer">
      <DevPanel snap={capture.dev} name={fileName(capture).replace(/\.png$/, '')} onclose={() => (devOpen = false)} {flash} />
    </div>
  {/if}
</div>

<style>
  .app.dev-open {
    grid-template: 52px minmax(0, 1fr) minmax(200px, 42vh) / 56px 1fr 280px;
    grid-template-areas: 'head head head' 'rail stage panel' 'dev dev dev';
  }
  .devdrawer {
    grid-area: dev;
    min-height: 0;
  }
  .devbtn {
    gap: 6px;
  }
  .devbtn svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .devbtn.bad {
    color: var(--fail);
  }
  .devbtn.on {
    background: var(--line);
  }
  .app {
    display: grid;
    grid-template: 52px 1fr / 56px 1fr 280px;
    grid-template-areas: 'head head head' 'rail stage panel';
    height: 100vh;
    overflow: hidden;
  }
  header {
    grid-area: head;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 0 12px 0 16px;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .title {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .title div {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.25;
  }
  .title span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .title .name {
    height: auto;
    padding: 0 4px;
    margin-left: -4px;
    font-weight: 600;
    max-width: 60vw;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    display: block;
  }
  .title .name:hover {
    background: var(--surface-2);
  }
  .rename {
    font: inherit;
    font-weight: 600;
    color: var(--text);
    background: var(--surface-2);
    border: 1px solid var(--signal);
    border-radius: 4px;
    padding: 0 4px;
    margin-left: -5px;
    width: min(60vw, 480px);
    outline: none;
  }
  .title span {
    font-size: 12px;
  }
  .muted {
    color: var(--muted);
  }
  .mono {
    font-family: var(--mono);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .sep {
    width: 1px;
    height: 20px;
    background: var(--line);
    margin: 0 4px;
  }
  button {
    all: unset;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border-radius: 6px;
    font-weight: 500;
    color: var(--text);
    transition:
      background 80ms var(--ease),
      opacity 80ms var(--ease);
  }
  button:focus-visible {
    outline: 2px solid var(--signal);
    outline-offset: 2px;
  }
  button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  button.quiet {
    background: var(--surface-2);
  }
  button.quiet:hover:not(:disabled) {
    background: var(--line);
  }
  button.primary {
    background: var(--signal);
    color: var(--on-signal);
  }
  button.primary:hover:not(:disabled) {
    opacity: 0.9;
  }
  button.primary kbd {
    color: inherit;
    opacity: 0.7;
    border-color: currentColor;
  }
  button.icon {
    width: 32px;
    padding: 0;
  }
  button.icon:hover:not(:disabled) {
    background: var(--surface-2);
  }
  button.wide {
    display: flex;
    width: 100%;
    box-sizing: border-box;
    margin-top: 8px;
  }
  kbd {
    font: 11px/1 var(--mono);
    color: var(--muted);
    padding: 2px 4px;
    border: 1px solid var(--line);
    border-radius: 4px;
  }
  svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .rail {
    grid-area: rail;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 12px 0;
    border-right: 1px solid var(--line);
    background: var(--surface);
  }
  .rail button {
    width: 40px;
    height: 40px;
    padding: 0;
  }
  .rail button svg {
    width: 20px;
    height: 20px;
  }
  .rail button:hover {
    background: var(--surface-2);
  }
  .rail button.on {
    background: color-mix(in srgb, var(--signal) 18%, transparent);
    color: var(--signal);
  }

  .stage {
    grid-area: stage;
    position: relative;
    display: grid;
    place-items: center;
    overflow: auto;
    background:
      radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--muted) 18%, transparent) 1px, transparent 0) 0 0 / 16px 16px,
      var(--ink);
  }
  .frame.on {
    box-sizing: content-box;
    border-radius: 4px;
  }
  .frame.on .canvas {
    overflow: hidden;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
  }
  .frames {
    display: flex;
    gap: 8px;
  }
  .frame-chip {
    width: 40px;
    height: 28px;
    padding: 0;
    border-radius: 6px;
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 18%, transparent);
  }
  .frame-chip.none {
    background:
      linear-gradient(135deg, transparent 46%, color-mix(in srgb, var(--muted) 70%, transparent) 46% 54%, transparent 54%),
      var(--surface);
  }
  .frame-chip.on {
    outline: 2px solid var(--signal);
    outline-offset: 2px;
  }
  .canvas {
    position: relative;
    box-shadow: var(--shadow);
    border-radius: 2px;
  }
  .canvas > svg {
    display: block;
    width: 100%;
    height: 100%;
    stroke: none;
    touch-action: none;
  }
  svg.tool-select {
    cursor: default;
  }
  svg.tool-select.over-text,
  svg.tool-retext {
    cursor: text;
  }
  .canvas :global(.retext-hover) {
    fill: none;
    stroke: var(--signal);
  }
  .retext-edit {
    position: absolute;
    margin: 0;
    padding: 2px 3px;
    border: 0;
    outline: 2px solid var(--signal);
    outline-offset: 1px;
    border-radius: 3px;
    box-sizing: content-box;
  }
  .canvas :global(.ghost) {
    fill: color-mix(in srgb, var(--signal) 8%, transparent);
    stroke: var(--signal);
  }
  .canvas :global(.ghost.secret) {
    fill: color-mix(in srgb, var(--fail) 10%, transparent);
    stroke: var(--fail);
  }
  .gate {
    position: absolute;
    left: 50%;
    bottom: 16px;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 6px 6px 14px;
    border-radius: 10px;
    background: var(--surface);
    border: 1px solid var(--fail);
    box-shadow: var(--shadow);
    white-space: nowrap;
  }
  .ok {
    color: var(--pass);
  }

  .warn {
    color: var(--fail);
  }
  .small.hint {
    margin-top: 10px;
  }
  .canvas :global(.text-sel) {
    fill: color-mix(in srgb, var(--signal) 32%, transparent);
    stroke: none;
  }
  .small {
    margin: 0;
    font-size: 12px;
    line-height: 1.6;
  }
  svg.tool-text {
    cursor: text;
  }
  svg.tool-arrow,
  svg.tool-box,
  svg.tool-highlight,
  svg.tool-spotlight,
  svg.tool-redact,
  svg.tool-mask,
  svg.tool-step,
  svg.tool-pen,
  svg.tool-crop {
    cursor: crosshair;
  }
  .canvas :global(.sel) {
    fill: none;
    stroke: var(--signal);
  }
  .canvas :global(.handle) {
    fill: #fff;
    stroke: var(--signal);
  }
  .canvas :global(.crop-dim) {
    fill: rgba(14, 14, 18, 0.6);
  }
  .canvas :global(.crop) {
    fill: none;
    stroke: #fff;
  }
  .text-edit {
    position: absolute;
    margin: 0;
    padding: 0;
    min-width: 40px;
    border: 1px dashed var(--signal);
    background: transparent;
    font-family: var(--font);
    font-weight: 600;
    line-height: 1.25;
    resize: none;
    outline: none;
    field-sizing: content;
  }
  .crop-bar,
  .zoom,
  .toast {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    border-radius: 10px;
    background: var(--surface);
    border: 1px solid var(--line);
    box-shadow: var(--shadow);
  }
  .crop-bar {
    bottom: 16px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 6px 6px 12px;
  }
  .zoom {
    top: 12px;
    padding: 2px 8px;
    font-size: 12px;
    color: var(--muted);
  }
  .toast {
    bottom: 64px;
    padding: 8px 14px;
    font-weight: 500;
  }
  .empty {
    color: var(--muted);
  }

  .panel {
    grid-area: panel;
    overflow-y: auto;
    border-left: 1px solid var(--line);
    background: var(--surface);
  }
  section {
    padding: 16px;
    border-bottom: 1px solid var(--line);
  }
  h2 {
    margin: 0 0 12px;
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
  }
  .swatches {
    display: flex;
    gap: 8px;
  }
  .swatch {
    width: 26px;
    height: 26px;
    padding: 0;
    border-radius: 50%;
    background: var(--c);
    /* A hairline in the text colour, so white shows on light and black on dark. */
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 22%, transparent);
  }
  .swatch.on {
    outline: 2px solid var(--signal);
    outline-offset: 2px;
  }
  .sizes {
    display: flex;
    gap: 4px;
    margin-top: 12px;
    padding: 3px;
    border-radius: 8px;
    background: var(--surface-2);
  }
  .sizes button {
    flex: 1;
    height: 28px;
  }
  .sizes button.on {
    background: var(--raised);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  }
  .env {
    display: grid;
    grid-template-columns: 72px 1fr;
    gap: 6px 8px;
    margin: 0;
    font-size: 12px;
  }
  .env dt {
    color: var(--muted);
  }
  .env dd {
    margin: 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .env a {
    color: var(--text);
  }
  .keys dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 6px 12px;
    margin: 0;
    font-size: 12px;
    align-items: center;
  }
  .keys dt {
    justify-self: start;
  }
  .keys dd {
    margin: 0;
    color: var(--muted);
  }
  @media (max-width: 800px) {
    .app {
      grid-template: 52px 1fr auto / 56px 1fr;
      grid-template-areas: 'head head' 'rail stage' 'panel panel';
    }
    .panel {
      border-left: 0;
      border-top: 1px solid var(--line);
      max-height: 40vh;
    }
  }
</style>
