<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { fade, fly, scale } from 'svelte/transition';
  import MiniSearch from 'minisearch';
  import {
    TRASH_DAYS,
    deleteForever,
    displayTitle,
    fileName,
    setTitle,
    listCaptures,
    imageScale,
    restoreCapture,
    saveCapture,
    trashCapture,
    type Capture,
  } from '@/lib/captures';
  import { exportPng, type Doc } from '@/editor/doc';
  import { flowHtml, flowMarkdown, stitchFlow } from '@/lib/flow-export';
  import { cleanFolder, forClipboard, getPrefs, setPrefs } from '@/lib/prefs';
  import { listFlows, putFlow, type Flow } from '@/lib/flows';
  import { saveImage } from '@/lib/download';
  import { allText, flatten, hideBlurred, nearestWord, selectionBoxes, selectionText, wordAt, type OcrLines } from '@/lib/livetext';

  // Where (the rail: all sites, one site, Trash) and what (the tabs: all, screenshots, flows) combine.
  type View = { kind: 'all' } | { kind: 'site'; domain: string } | { kind: 'trash' };
  type Show = 'all' | 'shots' | 'flows' | 'videos';
  const SHOW: Record<Show, string> = { all: 'All', shots: 'Screenshots', flows: 'Flows', videos: 'Videos' };

  let captures = $state<Capture[]>([]);
  let loaded = $state(false);
  let view = $state<View>({ kind: 'all' });
  let query = $state('');
  let selectedId = $state<string | null>(null);
  let flows = $state<Flow[]>([]);
  let previewId = $state<string | null>(null);
  let previewUrl = $state('');
  let confirmDeleteId = $state<string | null>(null);
  let toast = $state('');
  let searchEl = $state<HTMLInputElement>();
  let gridEl = $state<HTMLElement>();

  // Thumbnail object URLs, kept per capture and replaced only when the thumbnail changes.
  const thumbUrls = new Map<string, { key: string; url: string }>();
  function thumbUrl(c: Capture) {
    const blob = c.thumb ?? c.blob;
    const key = `${blob.size}:${c.edit ? JSON.stringify(c.edit).length : 0}`;
    const hit = thumbUrls.get(c.id);
    if (hit?.key === key) return hit.url;
    if (hit) URL.revokeObjectURL(hit.url);
    const url = URL.createObjectURL(blob);
    thumbUrls.set(c.id, { key, url });
    return url;
  }

  const live = $derived(captures.filter((c) => !c.deletedAt));

  // A flow is one card. Its steps fold into the first of them on screen, which stands for the whole
  // flow, so a site or a search that matches any step shows the flow. Trash lists captures one by one.
  const flowById = $derived(new Map(flows.map((f) => [f.id, f])));
  const flowOf = (c: Capture) => (c.flowId && !c.deletedAt ? flowById.get(c.flowId) : undefined);
  function fold(list: Capture[]) {
    const seen = new Set<string>();
    return list.filter((c) => {
      const f = flowOf(c);
      if (!f) return true;
      if (seen.has(f.id)) return false;
      seen.add(f.id);
      return true;
    });
  }
  let show = $state<Show>('all');
  const kindOf = (c: Capture): Show => (flowOf(c) ? 'flows' : c.kind === 'video' ? 'videos' : 'shots');
  const ofKind = (list: Capture[]) => (show === 'all' ? list : list.filter((c) => kindOf(c) === show));
  const cards = $derived(fold(ofKind(live)));
  const trash = $derived(captures.filter((c) => c.deletedAt));
  const reading = $derived(live.filter((c) => !c.ocrLines).length);

  const sites = $derived.by(() => {
    const m = new Map<string, { domain: string; url: string; count: number }>();
    for (const c of cards) {
      if (!c.domain) continue;
      const s = m.get(c.domain) ?? { domain: c.domain, url: c.url, count: 0 };
      s.count++;
      m.set(c.domain, s);
    }
    return [...m.values()].sort((a, b) => b.count - a.count);
  });

  const search = $derived.by(() => {
    const ms = new MiniSearch<{ id: string; title: string; domain: string; url: string; text: string }>({
      fields: ['title', 'domain', 'url', 'text'],
      // Fuzzy only for longer words: "hover" must not match "over", but OCR typos in long words should.
      searchOptions: { prefix: true, fuzzy: (term) => (term.length > 5 ? 0.2 : false), boost: { title: 3, domain: 2 }, combineWith: 'AND' },
    });
    ms.addAll(captures.map((c) => ({ id: c.id, title: `${displayTitle(c)} ${flowOf(c)?.name ?? ''}`, domain: c.domain, url: c.url, text: c.ocrText ?? '' })));
    return ms;
  });

  const shown = $derived.by(() => {
    const v = view;
    if (v.kind === 'trash') return trash;
    let list = ofKind(v.kind === 'site' ? live.filter((c) => c.domain === v.domain) : live);
    const q = query.trim();
    if (q) {
      // Search results are in order of best match.
      const ranked = new Map(search.search(q).map((r, i) => [r.id as string, i]));
      list = list.filter((c) => ranked.has(c.id)).sort((a, b) => ranked.get(a.id)! - ranked.get(b.id)!);
    } else if (order === 'oldest') list = [...list].reverse();
    return fold(list);
  });

  // Switching views or searching starts the selection over. Done here, synchronously, so a quick
  // J right after a switch isn't undone by a later reactive update.
  function setView(v: View) {
    view = v;
    selectedId = null;
  }

  // ── grouping: by date (Today, Yesterday…) or by site; remembered ───────────

  type Group = 'date' | 'site' | 'none';
  type Order = 'newest' | 'oldest';
  let groupBy = $state<Group>('date');
  let order = $state<Order>('newest');
  let viewMenu = $state(false);
  void getPrefs().then((p) => ((groupBy = p.libraryGroup), (order = p.libraryOrder)));
  function setGroupBy(g: Group) {
    groupBy = g;
    void setPrefs({ libraryGroup: g });
  }
  function setOrder(o: Order) {
    order = o;
    void setPrefs({ libraryOrder: o });
  }
  function setShow(s: Show) {
    show = s;
    selectedId = null;
  }

  const DAY = 86_400_000;
  function dateGroup(t: number) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (t >= today) return 'Today';
    if (t >= today - DAY) return 'Yesterday';
    if (t >= today - 6 * DAY) return 'Last 7 days';
    if (t >= new Date(now.getFullYear(), now.getMonth(), 1).getTime()) return 'Earlier this month';
    return new Date(t).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }

  // Search results keep their ranking and Trash its order, so neither is grouped. A site view
  // is already one site, so "by site" groups it by date.
  // Inside one site there's nothing to group by site: that view uses date (and the menu says so).
  const grouping = $derived<Group>(view.kind === 'site' && groupBy === 'site' ? 'date' : groupBy);
  const groupChoices = $derived(([['date', 'Date'], ['site', 'Site'], ['none', 'None']] as const).filter(([g]) => !(g === 'site' && view.kind === 'site')));
  const grouped = $derived.by(() => {
    if (query.trim() || view.kind === 'trash' || grouping === 'none') return [{ label: '', items: shown }];
    const by = grouping;
    const groups = new Map<string, Capture[]>();
    for (const c of shown) {
      const key = by === 'date' ? dateGroup(c.createdAt) : c.domain || (c.kind === 'pasted' ? 'Pasted' : 'Other');
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(c);
    }
    return [...groups].map(([label, items]) => ({ label, items }));
  });

  // Keyboard order follows what's on screen (site grouping reorders).
  const ordered = $derived(grouped.flatMap((g) => g.items));
  const selectedIndex = $derived(ordered.findIndex((c) => c.id === selectedId));
  const preview = $derived(captures.find((c) => c.id === previewId) ?? null);

  async function refresh() {
    captures = await listCaptures();
    flows = (await listFlows()).filter((f) => !f.deletedAt && f.steps.length);
    loaded = true;
  }

  const captureById = $derived(new Map(captures.map((c) => [c.id, c])));
  const openFlow = (f: Flow) => browser.runtime.sendMessage({ to: 'bg', type: 'open-flow', id: f.id });
  async function deleteFlow(f: Flow) {
    // The flow and its steps go to Trash together.
    await putFlow({ ...$state.snapshot(f), deletedAt: Date.now() } as Flow);
    for (const s of f.steps) await trashCapture(s.captureId);
    await refresh();
    flash('Flow moved to Trash.');
  }
  async function copyFlow(f: Flow) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': stitchFlow($state.snapshot(f) as Flow, captureById) })]);
      flash('Copied the whole flow as one image.');
    } catch (e) {
      flash(`Not copied: ${String(e)}`);
    }
  }
  async function copyFlowSteps(f: Flow) {
    const snap = $state.snapshot(f) as Flow;
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': new Blob([flowMarkdown(snap)], { type: 'text/plain' }),
        'text/html': new Blob([flowHtml(snap)], { type: 'text/html' }),
      }),
    ]);
    flash('Copied the steps.');
  }

  // ── actions ────────────────────────────────────────────────────────────────

  function flash(msg: string) {
    toast = msg;
    setTimeout(() => toast === msg && (toast = ''), 1800);
  }

  // Exports with edits applied, so what you copy is what you see.
  async function rendered(c: Capture, withFrame = true): Promise<Blob> {
    if (!c.edit || (!c.edit.layers.length && !c.edit.crop && !(withFrame && c.edit.frame))) return c.blob;
    const bmp = await createImageBitmap(c.blob);
    try {
      return await exportPng(bmp, c.edit as Doc, withFrame);
    } finally {
      bmp.close();
    }
  }

  // A video can't go on the clipboard (Chrome allows images and text only).
  const NO_COPY = 'Videos can’t be copied. Open it to save or drag it.';
  const isVideo = (c: Capture) => c.kind === 'video';
  const ext = (c: Capture) => (c.video?.mime.includes('webm') ? 'webm' : 'mp4');

  async function copy(c: Capture) {
    if (isVideo(c)) return flash(NO_COPY);
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': rendered(c).then((b) => forClipboard(b, c.scale ?? c.env.dpr ?? 1)) })]);
      flash('Copied. Paste anywhere.');
    } catch (e) {
      flash(`Not copied: ${String(e)}`);
    }
  }

  const edit = (c: Capture) => browser.runtime.sendMessage({ to: 'bg', type: 'open-capture', id: c.id });

  async function toTrash(c: Capture) {
    const i = ordered.indexOf(c);
    await trashCapture(c.id);
    await refresh();
    selectedId = ordered[Math.min(i, ordered.length - 1)]?.id ?? null;
    flash('Moved to Trash.');
  }

  async function restore(c: Capture) {
    await restoreCapture(c.id);
    await refresh();
    flash('Restored.');
  }

  // Permanent delete needs a second press: the only irreversible thing in the Library.
  async function removeForever(c: Capture) {
    if (confirmDeleteId !== c.id) {
      confirmDeleteId = c.id;
      flash('Press again to delete forever.');
      return;
    }
    confirmDeleteId = null;
    await deleteForever(c.id);
    await refresh();
    flash('Deleted forever.');
  }

  async function emptyTrash() {
    if (confirmDeleteId !== 'all') {
      confirmDeleteId = 'all';
      flash('Click again to empty Trash.');
      return;
    }
    confirmDeleteId = null;
    for (const c of trash) await deleteForever(c.id);
    await refresh();
  }

  async function openPreview(c: Capture) {
    if (isVideo(c)) return void (c.deletedAt ? flash('Restore it to watch it.') : edit(c));
    previewId = c.id;
    pvOpenedAt = performance.now();
    selectedId = c.id;
    pvSel = null;
    pvLines = c.ocrLines ?? null;
    if (!pvLines) void ocrNow(c).then((lines) => previewId === c.id && (pvLines = lines));
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    // Without the frame: the preview lines up with OCR word boxes for Live Text.
    previewUrl = URL.createObjectURL(await rendered(c, false));
  }

  // The second click of a double-click on a thumbnail lands on the preview's backdrop: keep it open.
  let pvOpenedAt = 0;
  function closeFromBackdrop() {
    if (performance.now() - pvOpenedAt > 400) closePreview();
  }

  function closePreview() {
    previewId = null;
    pvSel = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = '';
  }

  // ── Live Text ──────────────────────────────────────────────────────────────

  async function ocrNow(c: Capture): Promise<OcrLines> {
    if (c.ocrLines) return c.ocrLines;
    const r = (await browser.runtime.sendMessage({ to: 'bg', type: 'ocr-now', id: c.id })) as { lines?: OcrLines } | undefined;
    return r?.lines ?? [];
  }

  async function copyText(c: Capture) {
    if (isVideo(c)) return flash('Videos have no text to copy.');
    // Never copy words that sit under a blur.
    const text = allText(hideBlurred(await ocrNow(c), c.edit?.layers));
    if (!text) return flash('No text found in this capture.');
    await navigator.clipboard.writeText(text);
    flash('Text copied.');
  }

  let pvLines = $state<OcrLines | null>(null);
  let pvSel = $state<{ a: number; b: number } | null>(null);
  let pvOver = $state(false);
  let pvSvg = $state<SVGSVGElement>();
  let pvDragging = false;
  const pvWords = $derived(pvLines ? flatten(hideBlurred(pvLines, captures.find((x) => x.id === previewId)?.edit?.layers)) : []);
  const pvBoxes = $derived(pvSel ? selectionBoxes(pvWords, pvSel.a, pvSel.b) : []);
  const pvView = $derived.by(() => {
    const c = captures.find((x) => x.id === previewId);
    if (!c) return { x: 0, y: 0, width: 1, height: 1 };
    return (c.edit?.crop as { x: number; y: number; width: number; height: number } | null) ?? { x: 0, y: 0, width: c.width, height: c.height };
  });
  const pvPx = $derived(pvSvg ? pvView.width / Math.max(1, pvSvg.clientWidth) : 1);

  function pvPoint(e: PointerEvent) {
    const pt = pvSvg!.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(pvSvg!.getScreenCTM()!.inverse());
  }

  function pvDown(e: PointerEvent) {
    const p = pvPoint(e);
    const w = wordAt(pvWords, p.x, p.y, 3 * pvPx);
    pvSel = w >= 0 ? { a: w, b: w } : null;
    pvDragging = w >= 0;
    if (pvDragging) pvSvg!.setPointerCapture(e.pointerId);
  }

  function pvMove(e: PointerEvent) {
    const p = pvPoint(e);
    if (pvDragging && pvSel) pvSel = { a: pvSel.a, b: nearestWord(pvWords, p.x, p.y) };
    else pvOver = wordAt(pvWords, p.x, p.y, 3 * pvPx) >= 0;
  }

  async function select(i: number) {
    const c = ordered[Math.max(0, Math.min(ordered.length - 1, i))];
    if (!c) return;
    selectedId = c.id;
    if (previewId) void openPreview(c);
    await tick();
    gridEl?.querySelector(`[data-id="${c.id}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function columns() {
    const grid = gridEl?.querySelector<HTMLElement>('.grid');
    const first = grid?.querySelector<HTMLElement>('.card');
    if (!grid || !first) return 1;
    return Math.max(1, Math.round((grid.clientWidth + 16) / (first.offsetWidth + 16)));
  }

  // ── rename and save ────────────────────────────────────────────────────────

  let renamingId = $state<string | null>(null);
  let nameDraft = $state('');

  function startRename(c: Capture) {
    selectedId = c.id;
    nameDraft = displayTitle(c);
    renamingId = c.id;
  }

  async function finishRename(keep: boolean) {
    const id = renamingId;
    renamingId = null;
    const c = captures.find((x) => x.id === id);
    if (!c || !keep || nameDraft.trim() === displayTitle(c)) return;
    await setTitle(c.id, nameDraft);
    await refresh();
  }

  async function save(c: Capture) {
    // A video saves as recorded; trimming happens on its own page.
    const name = isVideo(c) ? fileName(c).replace(/\.png$/, `.${ext(c)}`) : fileName(c);
    await saveImage(isVideo(c) ? c.blob : await rendered(c), name);
    flash(`Saved as “${name}”.`);
  }

  let saveFolder = $state('');
  let saveAsk = $state(false);
  void getPrefs().then((p) => ((saveFolder = p.saveFolder), (saveAsk = p.saveAsk)));

  // ── bring images in: paste (⌘V) or drop files ──────────────────────────────

  async function importImages(files: File[]) {
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (!images.length) return;
    let last: Capture | null = null;
    for (const f of images) {
      const uad = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
      last = await saveCapture(f, {
        kind: 'pasted',
        url: '',
        pageTitle: f.name && f.name !== 'image.png' ? f.name.replace(/\.[a-z0-9]+$/i, '') : 'Pasted image',
        env: { browser: '', os: uad?.platform ?? '', viewport: [innerWidth, innerHeight], dpr: devicePixelRatio },
        scale: await imageScale(f),
      });
    }
    void browser.runtime.sendMessage({ to: 'bg', type: 'index' });
    setView({ kind: 'all' });
    query = '';
    await refresh();
    selectedId = last!.id;
    flash(images.length === 1 ? 'Added. Press E to edit.' : `Added ${images.length} images.`);
  }

  function onPaste(e: ClipboardEvent) {
    if (document.activeElement === searchEl) return; // pasting into search is just text
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.some((f) => f.type.startsWith('image/'))) {
      e.preventDefault();
      void importImages(files);
    }
  }

  let dropping = $state(false);

  // ── settings (kept to what matters) ─────────────────────────────────────────

  let settingsOpen = $state(false);
  let copyAtScreenSize = $state(true);
  void getPrefs().then((p) => (copyAtScreenSize = p.copyAtScreenSize));
  function toggleScreenSize() {
    copyAtScreenSize = !copyAtScreenSize;
    void setPrefs({ copyAtScreenSize });
  }

  // ── keyboard (SPEC §5.6) ───────────────────────────────────────────────────

  function onKey(e: KeyboardEvent) {
    const inSearch = document.activeElement === searchEl;
    if (inSearch) {
      if (e.key === 'Escape') {
        if (query) query = '';
        else searchEl?.blur();
      } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        searchEl?.blur();
        void select(0);
      }
      return;
    }
    if (renamingId) return; // the name field handles its own keys
    const c = ordered[selectedIndex];
    const mod = e.metaKey || e.ctrlKey;
    // On a flow card: Enter / Space opens it, ⌘C copies it as one image, ⇧⌘C as steps, ⌫ deletes it.
    const f = c && flowOf(c);
    if (f) {
      if (mod && e.shiftKey && e.key.toLowerCase() === 'c') return void (e.preventDefault(), copyFlowSteps(f));
      if (mod && e.key === 'c') return void (e.preventDefault(), copyFlow(f));
      if (!mod && [' ', 'e', 'Enter'].includes(e.key)) return void (e.preventDefault(), openFlow(f));
      if (!mod && (e.key === 'Backspace' || e.key === 'Delete')) return void deleteFlow(f);
      if (!mod && e.key === 'r') return void e.preventDefault(); // renamed on its own page
      if (mod && e.key === 's') return void e.preventDefault();
    }
    if (mod && e.key === 's' && c && view.kind !== 'trash') return void (e.preventDefault(), save(c));
    if (e.key === '/' || (mod && e.key === 'k')) return void (e.preventDefault(), searchEl?.focus());
    if (mod && e.shiftKey && e.key.toLowerCase() === 'c' && c) return void (e.preventDefault(), copyText(c));
    if (mod && e.key === 'c' && previewId && pvSel) {
      e.preventDefault();
      void navigator.clipboard.writeText(selectionText(pvWords, pvSel.a, pvSel.b)).then(() => flash('Text copied.'));
      return;
    }
    if (mod && e.key === 'c' && c) return void (e.preventDefault(), copy(c));
    if (mod) return;
    if (e.key === 'Escape') return previewId ? closePreview() : void (selectedId = null);
    if (e.key === 'j' || e.key === 'ArrowRight') return void (e.preventDefault(), select(selectedIndex + 1));
    if (e.key === 'k' || e.key === 'ArrowLeft') return void (e.preventDefault(), select(selectedIndex - 1));
    if (e.key === 'ArrowDown') return void (e.preventDefault(), select(selectedIndex + (previewId ? 1 : columns())));
    if (e.key === 'ArrowUp') return void (e.preventDefault(), select(selectedIndex - (previewId ? 1 : columns())));
    if (!c) return;
    if (e.key === ' ') return void (e.preventDefault(), previewId ? closePreview() : openPreview(c));
    if (e.key === 'e' || e.key === 'Enter') return void edit(c);
    if (e.key === 'Backspace' || e.key === 'Delete') return void (view.kind === 'trash' ? removeForever(c) : toTrash(c));
    if (e.key === 'r' && view.kind === 'trash') return void restore(c);
    if (e.key === 'r') return void (e.preventDefault(), startRename(c));
  }

  // ── formatting ─────────────────────────────────────────────────────────────

  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  function age(t: number) {
    const s = (Date.now() - t) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
    if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
    if (s < 86400 * 30) return rtf.format(-Math.round(s / 86400), 'day');
    return new Date(t).toLocaleDateString(undefined, { dateStyle: 'medium' });
  }
  function daysLeft(c: Capture) {
    return Math.max(0, TRASH_DAYS - Math.floor((Date.now() - (c.deletedAt ?? 0)) / 86400000));
  }
  const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const KIND: Record<string, string> = { pasted: 'Pasted', scroll: 'Scrolling box', 'full-page': 'Full page', element: 'Element', area: 'Area', visible: 'Visible', delayed: 'Delayed', repeat: 'Area' };
  // Chrome's favicon cache for extensions (needs the "favicon" permission).
  const favicon = (url: string) => `${location.origin}/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`;

  onMount(() => {
    void refresh();
    void browser.runtime.sendMessage({ to: 'bg', type: 'index' });
    // New captures and finished OCR show up without a reload.
    const timer = setInterval(() => document.visibilityState === 'visible' && refresh(), 2500);
    const onVis = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  });

</script>

<svelte:window
  onpointerdown={(e) => viewMenu && !(e.target as Element).closest('.view-menu') && (viewMenu = false)}
  onkeydown={(e) => (viewMenu && e.key === 'Escape' ? (viewMenu = false) : onKey(e))}
  onpaste={onPaste}
  ondragover={(e) => {
    if (e.dataTransfer?.types.includes('Files')) {
      e.preventDefault();
      dropping = true;
    }
  }}
  ondragleave={(e) => !e.relatedTarget && (dropping = false)}
  ondrop={(e) => {
    dropping = false;
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    void importImages([...e.dataTransfer.files]);
  }}
/>

<div class="app">
  <aside class="rail">
    <div class="brand"><img src="/icon/32.png" alt="" width="20" height="20" /> Prism</div>
    <nav aria-label="Library">
      <!-- Where it was taken. Counts follow the tab (All / Screenshots / Flows). -->
      <button class:on={view.kind === 'all'} onclick={() => setView({ kind: 'all' })}>
        <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.2" /><path d="M1.8 8h12.4M8 1.8c1.9 2 2.8 4 2.8 6.2S9.9 12.2 8 14.2C6.1 12.2 5.2 10.2 5.2 8S6.1 3.8 8 1.8z" /></svg>
        All sites <span class="count">{cards.length}</span>
      </button>
      {#if sites.length}
        {#each sites as s (s.domain)}
          <button class:on={view.kind === 'site' && view.domain === s.domain} onclick={() => setView({ kind: 'site', domain: s.domain })} title={s.domain}>
            <img class="fav" src={favicon(s.url)} alt="" width="16" height="16" />
            <span class="name">{s.domain}</span>
            <span class="count">{s.count}</span>
          </button>
        {/each}
      {/if}
      <div class="spacer"></div>
      <button class:on={settingsOpen} onclick={() => (settingsOpen = !settingsOpen)} aria-expanded={settingsOpen}>
        <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="2.2" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></svg>
        Settings
      </button>
      {#if settingsOpen}
        <div class="settings" transition:fly={{ y: 6, duration: 120 }}>
          <label class="toggle">
            <input type="checkbox" checked={copyAtScreenSize} onchange={toggleScreenSize} />
            <span>
              <strong>Copy at screen size</strong>
              <small class="muted">Retina captures paste at the size you saw them, not twice as big. Save and the Library keep full resolution.</small>
            </span>
          </label>
          <div class="save-to">
            <strong>Save to</strong>
            <label class="folder">
              <span class="muted">Downloads/</span>
              <input
                bind:value={saveFolder}
                placeholder="(Downloads itself)"
                aria-label="Subfolder of Downloads"
                onkeydown={(e) => e.stopPropagation()}
                onchange={() => {
                  saveFolder = cleanFolder(saveFolder);
                  void setPrefs({ saveFolder });
                }}
              />
            </label>
            <label class="toggle">
              <input type="checkbox" bind:checked={saveAsk} onchange={() => setPrefs({ saveAsk })} />
              <span><small>Ask where to save each time (lets you pick any folder)</small></span>
            </label>
            <small class="muted">Saving is optional; everything stays in your Library.</small>
          </div>
          <button class="link" onclick={() => browser.tabs.create({ url: 'chrome://extensions/shortcuts' })}>Change keyboard shortcuts ↗</button>
          <button class="link" onclick={() => browser.runtime.sendMessage({ to: 'bg', type: 'open-diagnostics' })} title="What Prism did: timings, failures, camera drops">Diagnostics ↗</button>
        </div>
      {/if}
      <button class:on={view.kind === 'trash'} onclick={() => setView({ kind: 'trash' })}>
        <svg viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /></svg>
        Trash <span class="count">{trash.length}</span>
      </button>
    </nav>
  </aside>

  <main>
    <header>
      <label class="search">
        <svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg>
        <input bind:this={searchEl} bind:value={query} oninput={() => (selectedId = null)} type="search" placeholder="Search screenshots, flows and videos…" aria-label="Search screenshots, flows and videos" />
        <kbd>/</kbd>
      </label>
      {#if view.kind !== 'trash'}
        <!-- What kind of thing. -->
        <div class="seg" role="radiogroup" aria-label="Show">
          {#each Object.entries(SHOW) as [k, label] (k)}
            <button class:on={show === k} onclick={() => setShow(k as Show)} role="radio" aria-checked={show === k}>{label}</button>
          {/each}
        </div>
        <!-- How it's arranged. -->
        <div class="view-menu">
          <button class="quiet" onclick={() => (viewMenu = !viewMenu)} aria-expanded={viewMenu} aria-haspopup="true">
            View <svg viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" /></svg>
          </button>
          {#if viewMenu}
            <div class="menu" role="menu" transition:fly={{ y: -4, duration: 120 }}>
              <p>Group by</p>
              {#each groupChoices as [g, label] (g)}
                <button role="menuitemradio" aria-checked={grouping === g} onclick={() => setGroupBy(g)}><i class:on={grouping === g}></i>{label}</button>
              {/each}
              <p>Order</p>
              {#each [['newest', 'Newest first'], ['oldest', 'Oldest first']] as [o, label] (o)}
                <button role="menuitemradio" aria-checked={order === o} onclick={() => setOrder(o as Order)}><i class:on={order === o}></i>{label}</button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
      <div class="status">
        {#if reading}<span class="muted reading"><i></i>Reading text in {reading} screenshot{reading === 1 ? '' : 's'}…</span>{/if}
        {#if view.kind === 'trash' && trash.length}
          <button class="quiet" onclick={emptyTrash}>{confirmDeleteId === 'all' ? 'Click again to empty' : 'Empty Trash'}</button>
        {/if}
      </div>
    </header>

    {#if view.kind !== 'trash' && (view.kind === 'site' || show !== 'all')}
      <p class="summary">
        <span>{[view.kind === 'site' ? view.domain : '', show !== 'all' ? SHOW[show] : ''].filter(Boolean).join(' · ')} · {shown.length}</span>
        <button onclick={() => (setView({ kind: 'all' }), setShow('all'))} aria-label="Show everything" title="Show everything">×</button>
      </p>
    {/if}
    {#if view.kind === 'trash'}
      <p class="note muted">Captures in Trash are deleted forever after {TRASH_DAYS} days. <kbd>R</kbd> restores · <kbd>⌫</kbd> twice deletes now.</p>
    {/if}

    {#if !loaded}
      <div></div>
    {:else if !shown.length}
      <div class="empty">
        {#if query}
          <p><strong>Nothing matches “{query}”.</strong></p>
          <p class="muted">Search looks at titles, flow names, sites and the text inside your screenshots.</p>
        {:else if view.kind === 'trash'}
          <p><strong>Trash is empty.</strong></p>
        {:else if show === 'flows'}
          <p><strong>No flows yet.</strong></p>
          <p class="muted">A flow is a step-by-step guide: capture each screen, and Prism writes the steps from what you clicked and typed. Share it as one image, a GIF or a PDF.</p>
          <p class="muted">Start one from the Prism menu or <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>F</kbd>, then press <strong>+ Step</strong> at each screen.</p>
        {:else if show === 'shots' && live.length}
          <p><strong>No screenshots here.</strong></p>
        {:else if show === 'videos'}
          <p><strong>No videos yet.</strong></p>
          <p class="muted">Record a tab from the Prism menu or <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>V</kbd>. Up to 5 minutes.</p>
        {:else}
          <p><strong>No captures yet.</strong></p>
          <p class="muted">Press <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>S</kbd> on any page, or paste an image here (<kbd>⌘V</kbd>).</p>
        {/if}
      </div>
    {:else}
      <div class="list" bind:this={gridEl} aria-label="Captures" role="listbox" tabindex="-1">
        {#each grouped as g (g.label)}
        {#if g.label}<h3 class="group">{g.label} <span class="count">{g.items.length}</span></h3>{/if}
        <div class="grid">
        {#each g.items as c, i (c.id)}
          {@const f = flowOf(c)}
          <div
            style="--i:{Math.min(i, 10)}"
            class="card"
            class:selected={c.id === selectedId}
            data-id={c.id}
            onclick={() => (selectedId = c.id)}
            ondblclick={() => (f ? openFlow(f) : view.kind === 'trash' ? openPreview(c) : edit(c))}
            onkeydown={() => {}}
            role="option"
            aria-selected={c.id === selectedId}
            tabindex="-1"
            aria-label={f ? `Flow: ${f.name || 'Flow'}` : displayTitle(c)}
          >
            {#if f}
            <!-- A flow: a deck of its steps, the first one on top. -->
            {@const first = captureById.get(f.steps[0]!.captureId)}
            <div class="thumb deck" onclick={(e) => (e.stopPropagation(), (selectedId = c.id), openFlow(f))} onkeydown={() => {}} role="presentation">
              <i class="back b2"></i><i class="back b1"></i>
              <div class="front">{#if first}<img src={thumbUrl(first)} alt="" loading="lazy" decoding="async" />{/if}</div>
              <span class="kind">Flow · {f.steps.length} step{f.steps.length === 1 ? '' : 's'}</span>
              <div class="hover">
                <button onclick={(e) => (e.stopPropagation(), copyFlow(f))} title="The whole flow as one image (⌘C)">Copy</button>
                <button onclick={(e) => (e.stopPropagation(), openFlow(f))}>Open</button>
                <button class="del" onclick={(e) => (e.stopPropagation(), deleteFlow(f))} title="Move to Trash (⌫)" aria-label="Delete"><svg viewBox="0 0 16 16"><path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 8.6a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.6" /></svg></button>
              </div>
            </div>
            <div class="meta">
              <strong title={f.name}>{f.name || 'Flow'}</strong>
              <span class="muted">
                <img class="fav" src={favicon(c.url)} alt="" width="14" height="14" />
                <span class="name">{c.domain || 'page'}</span>
                <span class="age">{age(f.createdAt)}</span>
              </span>
            </div>
            {:else}
            <!-- Page-sized captures fill the card from the top; small ones (elements, areas) sit whole inside it. -->
            <!-- Click the picture to see it large (a video: to play it); the hover buttons do the rest. -->
            <div
              class="thumb"
              class:fit={!['visible', 'full-page', 'scroll', 'delayed', 'video'].includes(c.kind)}
              onclick={(e) => (e.stopPropagation(), (selectedId = c.id), c.video ? edit(c) : openPreview(c))}
              onkeydown={() => {}}
              role="presentation"
            >
              <img src={thumbUrl(c)} alt="" loading="lazy" decoding="async" />
              <span class="kind">{c.video ? `Video · ${clock(c.video.trim ? c.video.trim.end - c.video.trim.start : c.video.duration)}` : (KIND[c.kind] ?? c.kind)}</span>
              {#if c.video}<span class="play-badge" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M5.5 4v8l6.5-4z" /></svg></span>{/if}
              {#if c.edit?.layers.length || c.edit?.crop || c.edit?.frame}<span class="edited" title="Edited">Edited</span>{/if}
              <div class="hover">
                {#if view.kind === 'trash'}
                  <button onclick={(e) => (e.stopPropagation(), restore(c))}>Restore</button>
                  <button onclick={(e) => (e.stopPropagation(), removeForever(c))}>{confirmDeleteId === c.id ? 'Confirm' : 'Delete'}</button>
                {:else if c.video}
                  <button onclick={(e) => (e.stopPropagation(), edit(c))}>Open</button>
                  <button onclick={(e) => (e.stopPropagation(), save(c))} title="Save as recorded (⌘S)">Save</button>
                  <button class="del" onclick={(e) => (e.stopPropagation(), toTrash(c))} title="Move to Trash (⌫)" aria-label="Delete"><svg viewBox="0 0 16 16"><path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 8.6a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.6" /></svg></button>
                {:else}
                  <button onclick={(e) => (e.stopPropagation(), copy(c))}>Copy</button>
                  <button onclick={(e) => (e.stopPropagation(), edit(c))}>Edit</button>
                  <button onclick={(e) => (e.stopPropagation(), openPreview(c))} title="See it large (Space)">Preview</button>
                  <button class="del" onclick={(e) => (e.stopPropagation(), toTrash(c))} title="Move to Trash (⌫)" aria-label="Delete"><svg viewBox="0 0 16 16"><path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 8.6a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.6" /></svg></button>
                {/if}
              </div>
            </div>
            <div class="meta">
              {#if renamingId === c.id}
                <!-- svelte-ignore a11y_autofocus -->
                <input
                  class="rename"
                  bind:value={nameDraft}
                  autofocus
                  aria-label="Name"
                  onclick={(e) => e.stopPropagation()}
                  onkeydown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') finishRename(true);
                    if (e.key === 'Escape') finishRename(false);
                  }}
                  onblur={() => finishRename(true)}
                />
              {:else}
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <strong title="{displayTitle(c)} · double-click or R to rename" ondblclick={(e) => (e.stopPropagation(), view.kind !== 'trash' && startRename(c))}>{displayTitle(c)}</strong>
              {/if}
              <span class="muted">
                <img class="fav" src={favicon(c.url)} alt="" width="14" height="14" />
                <span class="name">{c.domain || (c.kind === 'pasted' ? 'Pasted' : 'page')}</span>
                <span class="age">{view.kind === 'trash' ? `${daysLeft(c)} days left` : age(c.createdAt)}</span>
              </span>
            </div>
            {/if}
          </div>
        {/each}
        </div>
        {/each}
      </div>
    {/if}
  </main>
</div>

{#if preview}
  <div class="preview" role="dialog" aria-label="Preview" onclick={closeFromBackdrop} onkeydown={() => {}} tabindex="-1" transition:fade={{ duration: 120 }}>
    <figure onclick={(e) => e.stopPropagation()} onkeydown={() => {}} role="presentation" transition:scale={{ start: 0.98, duration: 160, opacity: 1 }}>
      {#if previewUrl}
        <!-- The rendered image sits at its crop position, so OCR word boxes (original pixels) line up. -->
        <svg
          bind:this={pvSvg}
          class="pv"
          class:over-text={pvOver}
          viewBox="{pvView.x} {pvView.y} {pvView.width} {pvView.height}"
          style="aspect-ratio:{pvView.width} / {pvView.height}; width:min(100%, {pvView.width / (preview.scale || preview.env.dpr || 1)}px, calc((100vh - 160px) * {pvView.width / pvView.height}))"
          onpointerdown={pvDown}
          onpointermove={pvMove}
          onpointerup={() => (pvDragging = false)}
          role="img"
          aria-label={displayTitle(preview)}
        >
          <image href={previewUrl} x={pvView.x} y={pvView.y} width={pvView.width} height={pvView.height} />
          {#each pvBoxes as b, i (i)}
            <rect class="text-sel" x={b.x - 2 * pvPx} y={b.y - 2 * pvPx} width={b.width + 4 * pvPx} height={b.height + 4 * pvPx} rx={2 * pvPx} />
          {/each}
        </svg>
      {/if}
      <figcaption>
        <div>
          <strong>{displayTitle(preview)}</strong>
          <span class="muted">{preview.domain} · {preview.width} × {preview.height} · {age(preview.createdAt)}</span>
        </div>
        <div class="actions">
          {#if pvSel}
            <button class="quiet" onclick={() => navigator.clipboard.writeText(selectionText(pvWords, pvSel!.a, pvSel!.b)).then(() => flash('Text copied.'))}>Copy selection <kbd>⌘C</kbd></button>
          {:else}
            <button class="quiet" onclick={() => copyText(preview)}>Copy text <kbd>⇧⌘C</kbd></button>
          {/if}
          <button class="quiet" onclick={() => copy(preview)}>Copy image</button>
          <button class="quiet" onclick={() => save(preview)}>Save <kbd>⌘S</kbd></button>
          <button class="quiet" onclick={() => { const c = preview; closePreview(); void toTrash(c); }} title="Move to Trash (⌫)">Delete</button>
          <button class="primary" onclick={() => edit(preview)}>Edit <kbd>E</kbd></button>
        </div>
      </figcaption>
    </figure>
  </div>
{/if}

{#if toast}<div class="toast" role="status" transition:fly={{ y: 8, duration: 120 }}>{toast}</div>{/if}
{#if dropping}<div class="drop" aria-hidden="true"><span>Drop images to add them</span></div>{/if}

<style>
  .app {
    display: grid;
    grid-template-columns: 240px 1fr;
    height: 100vh;
  }
  .muted {
    color: var(--muted);
  }
  kbd {
    font: 11px/1 var(--mono);
    color: var(--muted);
    padding: 2px 5px;
    border: 1px solid var(--line);
    border-radius: 4px;
  }
  svg {
    width: 16px;
    height: 16px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  button {
    all: unset;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    box-sizing: border-box;
    border-radius: 6px;
    font-weight: 500;
    transition:
      background 80ms var(--ease),
      opacity 80ms var(--ease);
  }
  button:focus-visible {
    outline: 2px solid var(--signal);
    outline-offset: 2px;
  }
  button.quiet {
    height: 32px;
    padding: 0 12px;
    background: var(--surface-2);
  }
  button.quiet:hover {
    background: var(--line);
  }
  button.primary {
    height: 32px;
    padding: 0 12px;
    background: var(--signal);
    color: var(--on-signal);
  }
  button.primary kbd {
    color: inherit;
    border-color: currentColor;
    opacity: 0.7;
  }

  /* Rail */
  .rail {
    display: flex;
    flex-direction: column;
    padding: 16px 12px;
    border-right: 1px solid var(--line);
    background: var(--surface);
    overflow-y: auto;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 8px 16px;
    font-weight: 600;
    font-size: 15px;
  }
  nav {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
  }
  nav button {
    height: 32px;
    padding: 0 8px;
    color: var(--text);
  }
  nav button:hover {
    background: var(--surface-2);
  }
  nav button.on {
    background: color-mix(in srgb, var(--signal) 16%, transparent);
    color: var(--signal);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count {
    margin-left: auto;
    font: 12px var(--mono);
    color: var(--muted);
  }
  .spacer {
    flex: 1;
    min-height: 16px;
  }
  .settings {
    margin: 4px 0 8px;
    padding: 12px;
    border-radius: 10px;
    background: var(--surface-2);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .toggle {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    cursor: pointer;
  }
  .toggle input {
    margin-top: 3px;
    accent-color: var(--signal);
  }
  .toggle span {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .toggle strong {
    font-weight: 500;
  }
  .toggle small {
    font-size: 12px;
    line-height: 1.45;
  }
  button.link {
    height: auto;
    padding: 0;
    font-size: 12px;
    color: var(--signal);
  }
  .fav {
    flex: none;
    border-radius: 3px;
  }

  /* Main */
  main {
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 16px 24px;
    border-bottom: 1px solid var(--line);
  }
  .search {
    flex: 1;
    max-width: 640px;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 40px;
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--surface);
    color: var(--muted);
    transition: border-color 80ms var(--ease);
  }
  .search:focus-within {
    border-color: var(--signal);
  }
  .search input {
    all: unset;
    flex: 1;
    color: var(--text);
    font-size: 14px;
  }
  .search input::placeholder {
    color: var(--muted);
  }
  .status {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-left: auto;
    font-size: 12px;
  }
  .reading {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .reading i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--signal);
    animation: pulse 1s ease-in-out infinite alternate;
  }
  @keyframes pulse {
    to {
      opacity: 0.3;
    }
  }
  .note {
    margin: 12px 24px 0;
    font-size: 12px;
  }
  /* What you're looking at when narrowed down, with a way back to everything. */
  .summary {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 12px 24px 0;
    font-size: 13px;
    font-weight: 500;
  }
  .summary button {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    color: var(--muted);
    font-size: 15px;
  }
  .summary button:hover {
    background: var(--surface-2);
    color: var(--text);
  }
  .view-menu {
    position: relative;
  }
  .view-menu > button svg {
    width: 12px;
    height: 12px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
  }
  .view-menu .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    z-index: 10;
    min-width: 180px;
    padding: 6px;
    border-radius: 10px;
    background: var(--surface);
    border: 1px solid var(--line);
    box-shadow: var(--shadow);
  }
  .view-menu .menu p {
    margin: 6px 8px 4px;
    font-size: 11px;
    color: var(--muted);
  }
  .view-menu .menu button {
    display: flex;
    width: 100%;
    justify-content: flex-start;
    gap: 8px;
    height: 30px;
    padding: 0 8px;
    border-radius: 6px;
    box-sizing: border-box;
  }
  .view-menu .menu button:hover {
    background: var(--surface-2);
  }
  .view-menu .menu i {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1.5px var(--muted);
  }
  .view-menu .menu i.on {
    box-shadow: inset 0 0 0 4px var(--signal);
  }
  .empty {
    margin: auto;
    text-align: center;
    padding: 48px 16px;
  }
  .empty p {
    margin: 6px 0;
  }

  /* Grid */
  .list {
    padding: 8px 24px 24px;
    overflow-y: auto;
    outline: none;
  }
  .group {
    position: sticky;
    top: -8px;
    z-index: 2;
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0 -24px;
    padding: 16px 24px 10px;
    background: color-mix(in srgb, var(--ink) 92%, transparent);
    backdrop-filter: blur(6px);
    font-size: 13px;
    font-weight: 600;
  }
  .group .count {
    margin-left: 0;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 16px;
    padding-top: 8px;
    align-content: start;
  }
  .seg {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border-radius: 8px;
    background: var(--surface-2);
    font-size: 12px;
  }
  .seg button {
    height: 26px;
    padding: 0 10px;
    border-radius: 6px;
  }
  .seg button.on {
    background: var(--raised);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  }
  .rename {
    font: inherit;
    font-weight: 500;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--signal);
    border-radius: 4px;
    padding: 0 4px;
    margin-left: -5px;
    outline: none;
    min-width: 0;
  }
  .save-to {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .save-to strong {
    font-weight: 500;
  }
  .folder {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 8px;
    height: 30px;
    border-radius: 6px;
    background: var(--surface);
    border: 1px solid var(--line);
    font-size: 12px;
  }
  .folder:focus-within {
    border-color: var(--signal);
  }
  .folder input {
    all: unset;
    flex: 1;
    min-width: 0;
    color: var(--text);
  }
  /* Cards rise in gently when they first appear (not on every refresh: they're keyed). */
  .card {
    animation: appear var(--slow) var(--ease) backwards;
    animation-delay: calc(var(--i, 0) * 18ms);
    border-radius: 10px;
    outline: none;
    cursor: default;
    content-visibility: auto;
    contain-intrinsic-size: 240px 220px;
  }
  @keyframes appear {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  .thumb {
    position: relative;
    aspect-ratio: 16 / 10;
    border-radius: 10px;
    overflow: hidden;
    background: var(--surface-2);
    border: 1px solid var(--line);
    transition:
      border-color 80ms var(--ease),
      box-shadow 80ms var(--ease);
  }
  .card:hover .thumb {
    border-color: color-mix(in srgb, var(--muted) 50%, transparent);
  }
  .card.selected .thumb {
    border-color: var(--signal);
    box-shadow: 0 0 0 1px var(--signal);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top;
    display: block;
  }
  /* A flow card: a deck of its steps, the first on top, two card edges behind. */
  .thumb.deck .back,
  .thumb.deck .front {
    position: absolute;
    border-radius: 6px 6px 0 0;
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--line);
  }
  .thumb.deck .b2 {
    inset: 8px 40px 0;
    opacity: 0.5;
  }
  .thumb.deck .b1 {
    inset: 15px 26px 0;
    opacity: 0.8;
  }
  .thumb.deck .front {
    inset: 22px 12px 0;
    overflow: hidden;
    box-shadow:
      0 0 0 1px var(--line),
      0 -2px 8px rgba(0, 0, 0, 0.06);
  }
  .thumb.deck .front img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center top;
  }
  .play-badge {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 44px;
    height: 44px;
    margin: -22px 0 0 -22px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: rgba(14, 14, 18, 0.55);
    backdrop-filter: blur(4px);
    pointer-events: none;
  }
  .play-badge svg {
    width: 18px;
    height: 18px;
    fill: #fff;
  }
  .thumb.fit {
    background:
      radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--muted) 22%, transparent) 1px, transparent 0) 0 0 / 12px 12px,
      var(--surface-2);
  }
  .thumb.fit img {
    padding: 16px;
    object-fit: contain;
    object-position: center;
    box-sizing: border-box;
    filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.18));
  }
  .age {
    flex: none;
    margin-left: auto;
  }
  .kind,
  .edited {
    position: absolute;
    top: 8px;
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 500;
    background: rgba(14, 14, 18, 0.72);
    color: #ececf1;
  }
  .kind {
    left: 8px;
  }
  .edited {
    right: 8px;
  }
  .hover {
    position: absolute;
    inset: auto 8px 8px 8px;
    display: flex;
    gap: 4px;
    justify-content: flex-end;
    opacity: 0;
    transform: translateY(4px);
    transition:
      opacity 120ms var(--ease),
      transform 120ms var(--ease);
  }
  .card:hover .hover,
  .card.selected .hover {
    opacity: 1;
    transform: none;
  }
  .hover button {
    height: 28px;
    padding: 0 10px;
    background: rgba(14, 14, 18, 0.82);
    color: #ececf1;
    backdrop-filter: blur(6px);
  }
  .hover button:hover {
    background: rgba(14, 14, 18, 0.95);
  }
  .hover button.del {
    padding: 0 7px;
  }
  .hover button.del svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .hover button.del:hover {
    background: #c4313a;
  }
  .thumb {
    cursor: zoom-in;
  }
  .thumb.deck {
    cursor: pointer;
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 2px 0;
    min-width: 0;
  }
  .meta strong {
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta span {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    min-width: 0;
  }

  /* Preview */
  .preview {
    position: fixed;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 32px;
    background: rgba(14, 14, 18, 0.7);
    backdrop-filter: blur(4px);
    z-index: 10;
  }
  figure {
    margin: 0;
    display: flex;
    flex-direction: column;
    max-width: min(1400px, 100%);
    max-height: 100%;
    border-radius: 12px;
    overflow: hidden;
    background: var(--surface);
    border: 1px solid var(--line);
    box-shadow: var(--shadow);
  }
  .pv {
    display: block;
    flex: none; /* the figure is a flex column; without this the image collapses to a strip */
    height: auto;
    user-select: none;
    min-height: 0;
    max-height: calc(100vh - 160px);
    margin: 0 auto;
    background: var(--ink);
    touch-action: none;
  }
  .pv.over-text {
    cursor: text;
  }
  .pv :global(.text-sel) {
    fill: color-mix(in srgb, var(--signal) 32%, transparent);
  }
  figure kbd {
    margin-left: 2px;
  }
  figcaption {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 12px 16px;
  }
  figcaption div:first-child {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  figcaption span {
    font-size: 12px;
  }
  .actions {
    display: flex;
    gap: 8px;
  }
  .toast {
    position: fixed;
    left: 50%;
    bottom: 24px;
    transform: translateX(-50%);
    padding: 8px 14px;
    border-radius: 10px;
    background: var(--surface);
    border: 1px solid var(--line);
    box-shadow: var(--shadow);
    font-weight: 500;
    z-index: 20;
  }
  .drop {
    position: fixed;
    inset: 12px;
    display: grid;
    place-items: center;
    border: 2px dashed var(--signal);
    border-radius: 14px;
    background: color-mix(in srgb, var(--signal) 8%, transparent);
    pointer-events: none;
    z-index: 30;
    font-weight: 500;
    font-size: 15px;
  }
  .drop span {
    padding: 8px 14px;
    border-radius: 10px;
    background: var(--surface);
    box-shadow: var(--shadow);
  }
  @media (max-width: 720px) {
    .app {
      grid-template-columns: 1fr;
      grid-template-rows: auto 1fr;
    }
    .rail {
      flex-direction: row;
      border-right: 0;
      border-bottom: 1px solid var(--line);
      overflow-x: auto;
    }
    nav {
      flex-direction: row;
    }
    .spacer {
      display: none;
    }
    header {
      padding: 12px 16px;
    }
    .grid {
      padding: 16px;
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
    }
  }
</style>
