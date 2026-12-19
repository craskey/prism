<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import { displayTitle, fileName, getCapture, saveCapture, setTitle, setVideoTrim, trashCapture, type Capture } from '@/lib/captures';
  import { saveImage } from '@/lib/download';
  import { GIF_MAX_S, clock, frameToPng, rangeToGif, trimToMp4 } from '@/lib/video-export';

  // A recording (SPEC §8.1): watch it, trim the ends, get it out. The clipboard can't hold video,
  // so sharing is Save (or drag) — like the flow GIF.

  let capture = $state<Capture | null>(null);
  let missing = $state(false);
  let src = $state('');
  let video = $state<HTMLVideoElement>();
  let duration = $state(0);
  let time = $state(0);
  let playing = $state(false);
  let speed = $state(1);
  let start = $state(0);
  let end = $state(0);
  let busy = $state('');
  let toast = $state('');
  let renaming = $state(false);
  let nameDraft = $state('');
  let track = $state<HTMLDivElement>();

  const trimmed = $derived(start > 0.05 || end < duration - 0.05);
  const kept = $derived(Math.max(0, end - start));
  const pct = (t: number) => (duration ? (t / duration) * 100 : 0);
  const baseName = $derived(capture ? fileName(capture).replace(/\.png$/, '') : 'Prism video');

  function flash(msg: string) {
    toast = msg;
    setTimeout(() => toast === msg && (toast = ''), 2200);
  }

  // ── playback ───────────────────────────────────────────────────────────────

  function togglePlay() {
    if (!video) return;
    if (video.paused) {
      // Play the kept part: from the start handle when outside it.
      if (video.currentTime < start || video.currentTime >= end - 0.05) video.currentTime = start;
      void video.play();
    } else video.pause();
  }

  function onTime() {
    time = video!.currentTime;
    if (!video!.paused && time >= end) {
      video!.pause();
      video!.currentTime = end;
    }
  }

  function setSpeed(s: number) {
    speed = s;
    if (video) video.playbackRate = s;
  }

  // ── timeline: click to seek, drag the handles to trim ──────────────────────

  let dragging: 'start' | 'end' | 'seek' | null = null;
  const timeAt = (x: number) => {
    const r = track!.getBoundingClientRect();
    return Math.max(0, Math.min(duration, ((x - r.left) / r.width) * duration));
  };
  function down(e: PointerEvent, what: 'start' | 'end' | 'seek') {
    e.preventDefault();
    e.stopPropagation();
    dragging = what;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    move(e);
  }
  function move(e: PointerEvent) {
    if (!dragging || !video) return;
    const t = timeAt(e.clientX);
    if (dragging === 'start') start = Math.min(t, end - 0.5);
    else if (dragging === 'end') end = Math.max(t, start + 0.5);
    else video.currentTime = Math.max(start, Math.min(end, t));
    if (dragging !== 'seek') video.currentTime = dragging === 'start' ? start : end;
  }
  function up() {
    if (dragging === 'start' || dragging === 'end') void saveTrim();
    dragging = null;
  }
  // I / O set the ends at the playhead, like most editors.
  function setIn() {
    start = Math.min(time, end - 0.5);
    void saveTrim();
  }
  function setOut() {
    end = Math.max(time, start + 0.5);
    void saveTrim();
  }
  function resetTrim() {
    start = 0;
    end = duration;
    void saveTrim();
  }
  const saveTrim = () => setVideoTrim(capture!.id, trimmed ? { start, end } : undefined);

  // ── getting it out ─────────────────────────────────────────────────────────

  const ext = () => (capture?.video?.mime.includes('webm') ? 'webm' : 'mp4');

  async function save() {
    if (busy || !capture) return;
    try {
      // Untrimmed MP4 goes out as recorded; anything else is converted (trimmed) to MP4 first.
      if (!trimmed && ext() === 'mp4') {
        await saveImage(capture.blob, `${baseName}.mp4`);
      } else {
        busy = 'Preparing MP4… 0%';
        const out = await trimToMp4(capture.blob, start, end, (p) => (busy = `Preparing MP4… ${Math.round(p * 100)}%`));
        await saveImage(out, `${baseName}.mp4`);
      }
      flash(`Saved “${baseName}.mp4”. Drag it into a chat or an issue.`);
    } catch (e) {
      flash(`Not saved: ${String(e)}`);
    } finally {
      busy = '';
    }
  }

  async function saveGif() {
    if (busy) return;
    if (kept > GIF_MAX_S) return flash(`GIFs are for short clips. Trim to ${GIF_MAX_S} s or less (now ${Math.round(kept)} s).`);
    try {
      busy = 'Making GIF… 0%';
      const gif = await rangeToGif(src, start, end, (p) => (busy = `Making GIF… ${Math.round(p * 100)}%`));
      await saveImage(gif, `${baseName}.gif`);
      flash(`Saved “${baseName}.gif”.`);
    } catch (e) {
      flash(`No GIF: ${String(e)}`);
    } finally {
      busy = '';
    }
  }

  // The frame on screen becomes a normal screenshot: editable, searchable, in Screenshots.
  async function frameToShot() {
    if (!video || !capture) return;
    video.pause();
    const png = await frameToPng(video);
    const c = $state.snapshot(capture) as Capture; // plain data: IndexedDB can't store reactive proxies
    const shot = await saveCapture(png, {
      kind: 'visible',
      url: c.url,
      pageTitle: c.pageTitle,
      env: c.env,
      scale: video.videoWidth / (c.env.viewport[0] || video.videoWidth),
      heading: `${displayTitle(c)} at ${clock(video.currentTime)}`,
    });
    void browser.runtime.sendMessage({ to: 'bg', type: 'index' });
    lastShot = shot.id;
    flash(`Frame at ${clock(video.currentTime)} saved as a screenshot. Press E to edit it.`);
  }
  let lastShot = $state<string | null>(null);

  async function remove() {
    if (!capture) return;
    await trashCapture(capture.id);
    // Done here: back to the Library (this tab becomes it, or goes away if the Library is open).
    await browser.runtime.sendMessage({ to: 'bg', type: 'open-library', leave: true });
  }

  // Drag the file straight into a chat or a ticket.
  function dragOut(e: DragEvent) {
    if (!capture) return;
    e.dataTransfer!.setData('DownloadURL', `${capture.video!.mime}:${baseName}.${ext()}:${src}`);
    e.dataTransfer!.effectAllowed = 'copy';
  }

  // ── name ───────────────────────────────────────────────────────────────────

  function startRename() {
    nameDraft = displayTitle(capture!);
    renaming = true;
  }
  async function finishRename(keep: boolean) {
    if (!renaming) return;
    renaming = false;
    if (!keep || nameDraft.trim() === displayTitle(capture!)) return;
    await setTitle(capture!.id, nameDraft);
    capture = (await getCapture(capture!.id)) ?? capture;
    document.title = `${displayTitle(capture!)} · Prism`;
  }

  function onKey(e: KeyboardEvent) {
    if (renaming || e.target instanceof HTMLInputElement) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === 's') return void (e.preventDefault(), save());
    if (mod) return;
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'k') return void (e.preventDefault(), togglePlay());
    if (k === 'arrowleft' || k === 'j') return void (e.preventDefault(), video && (video.currentTime = Math.max(0, time - (e.shiftKey ? 1 : 5))));
    if (k === 'arrowright' || k === 'l') return void (e.preventDefault(), video && (video.currentTime = Math.min(duration, time + (e.shiftKey ? 1 : 5))));
    if (k === 'i') return setIn();
    if (k === 'o') return setOut();
    if (k === 'f') return void frameToShot();
    if (k === 'g') return void saveGif();
    if (k === 'e' && lastShot) return void browser.runtime.sendMessage({ to: 'bg', type: 'open-capture', id: lastShot });
  }

  onMount(async () => {
    const c = await getCapture(location.hash.slice(1));
    if (!c || c.kind !== 'video' || c.deletedAt) return void (missing = true);
    capture = c;
    document.title = `${displayTitle(c)} · Prism`;
    src = URL.createObjectURL(c.blob);
    // Recorded WebM has no duration in its header; the recorder's own count is exact enough.
    duration = c.video!.duration;
    start = c.video!.trim?.start ?? 0;
    end = c.video!.trim?.end ?? duration;
  });

  function onMeta() {
    if (Number.isFinite(video!.duration) && video!.duration > 0) {
      const wasFull = end >= duration - 0.05;
      duration = video!.duration;
      if (wasFull || end > duration) end = duration;
    }
    video!.currentTime = start;
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="page">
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
              aria-label="Video name"
              onkeydown={(e) => {
                if (e.key === 'Enter') finishRename(true);
                if (e.key === 'Escape') finishRename(false);
              }}
              onblur={() => finishRename(true)}
            />
          {:else}
            <button class="name" onclick={startRename} title="Rename">{displayTitle(capture)}</button>
          {/if}
          <span class="muted">
            {clock(duration)}{capture.domain ? ` · ${capture.domain}` : ''} · {new Date(capture.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
          </span>
        </div>
      {/if}
    </div>
    {#if capture}
      <div class="actions">
        <button class="quiet" onclick={() => browser.runtime.sendMessage({ to: 'bg', type: 'open-library' })}>Library</button>
        <span class="sep"></span>
        <button class="quiet" onclick={frameToShot} title="Save the frame on screen as a screenshot (F)">Frame → screenshot</button>
        <button class="quiet" onclick={saveGif} disabled={!!busy} title="A looping GIF of the kept part, up to {GIF_MAX_S} s (G)">GIF</button>
        <button class="primary" onclick={save} disabled={!!busy} title="Save the kept part as MP4 (⌘S)">{busy || 'Save MP4'} {#if !busy}<kbd>⌘S</kbd>{/if}</button>
      </div>
    {/if}
  </header>

  <main>
    {#if missing}
      <p class="empty">This recording isn't here anymore.</p>
    {:else if capture}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video
        bind:this={video}
        {src}
        onloadedmetadata={onMeta}
        ontimeupdate={onTime}
        onplay={() => (playing = true)}
        onpause={() => (playing = false)}
        onclick={togglePlay}
        draggable="true"
        ondragstart={dragOut}
      ></video>

      <div class="controls">
        <button class="play" onclick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)">
          {#if playing}
            <svg viewBox="0 0 16 16"><rect x="4" y="3" width="3" height="10" rx="1" /><rect x="9" y="3" width="3" height="10" rx="1" /></svg>
          {:else}
            <svg viewBox="0 0 16 16"><path d="M5 3.5v9l7.5-4.5z" /></svg>
          {/if}
        </button>
        <span class="time">{clock(time)} / {clock(duration)}</span>

        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="track" bind:this={track} onpointerdown={(e) => down(e, 'seek')} onpointermove={move} onpointerup={up}>
          <div class="cut" style="left:0;width:{pct(start)}%"></div>
          <div class="cut" style="left:{pct(end)}%;right:0"></div>
          <div class="kept" style="left:{pct(start)}%;width:{pct(end - start)}%"></div>
          <div class="head" style="left:{pct(time)}%"></div>
          <button class="handle" style="left:{pct(start)}%" onpointerdown={(e) => down(e, 'start')} onpointermove={move} onpointerup={up} aria-label="Trim start" title="Drag to trim the start (I)"></button>
          <button class="handle end" style="left:{pct(end)}%" onpointerdown={(e) => down(e, 'end')} onpointermove={move} onpointerup={up} aria-label="Trim end" title="Drag to trim the end (O)"></button>
        </div>

        <div class="speed" role="radiogroup" aria-label="Speed">
          {#each [1, 1.5, 2] as s (s)}
            <button class:on={speed === s} onclick={() => setSpeed(s)} role="radio" aria-checked={speed === s}>{s}×</button>
          {/each}
        </div>
      </div>

      <p class="info muted">
        {#if trimmed}
          Keeping <strong>{clock(start)}–{clock(end)}</strong> ({clock(kept)}). <button class="link" onclick={resetTrim}>Undo trim</button>
        {:else}
          Drag the ends of the timeline to trim, or press <kbd>I</kbd> / <kbd>O</kbd> at the playhead.
        {/if}
        <span class="sep-dot">·</span> Drag the video into a chat or an issue to share it.
        <span class="sep-dot">·</span> Secrets on screen aren't hidden in videos.
        <span class="sep-dot">·</span> <button class="link danger" onclick={remove}>Move to Trash</button>
      </p>
    {/if}
  </main>
</div>

{#if toast}<div class="toast" role="status" transition:fly={{ y: 8, duration: 120 }}>{toast}</div>{/if}

<style>
  .page {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .title {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .title > div {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.3;
  }
  .muted {
    color: var(--muted);
    font-size: 12px;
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
    border-radius: 6px;
    font-weight: 500;
    transition: background var(--fast) var(--ease);
  }
  button:focus-visible {
    outline: 2px solid var(--signal);
    outline-offset: 2px;
  }
  button:disabled {
    opacity: 0.6;
    cursor: default;
  }
  button.quiet,
  button.primary {
    height: 32px;
    padding: 0 12px;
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
    min-width: 120px;
  }
  button.primary kbd {
    color: inherit;
    border-color: currentColor;
    opacity: 0.7;
  }
  kbd {
    font: 11px/1 var(--mono);
    color: var(--muted);
    padding: 2px 4px;
    border: 1px solid var(--line);
    border-radius: 4px;
  }
  .name {
    align-self: flex-start;
    font-weight: 600;
    font-size: 15px;
    padding: 0 4px;
    margin-left: -4px;
  }
  .name:hover {
    background: var(--surface-2);
  }
  .rename {
    font: inherit;
    font-weight: 600;
    font-size: 15px;
    color: var(--text);
    background: var(--surface-2);
    border: 1px solid var(--signal);
    border-radius: 4px;
    padding: 0 4px;
    margin-left: -5px;
    outline: none;
  }
  main {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 100%;
    max-width: 1200px;
    margin: 0 auto;
    padding: 20px 16px 32px;
    box-sizing: border-box;
  }
  video {
    width: 100%;
    max-height: calc(100vh - 220px);
    border-radius: 10px;
    background: #000;
    box-shadow: var(--shadow);
    cursor: pointer;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .play {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: var(--surface-2);
  }
  .play:hover {
    background: var(--line);
  }
  .play svg {
    width: 16px;
    height: 16px;
    fill: currentColor;
  }
  .time {
    font: 12px var(--mono);
    color: var(--muted);
    white-space: nowrap;
    min-width: 84px;
  }
  .track {
    position: relative;
    flex: 1;
    height: 36px;
    cursor: pointer;
    touch-action: none;
  }
  .track::before {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 14px;
    height: 8px;
    border-radius: 4px;
    background: var(--surface-2);
  }
  .kept {
    position: absolute;
    top: 14px;
    height: 8px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--signal) 45%, transparent);
  }
  .cut {
    position: absolute;
    top: 14px;
    height: 8px;
    background: repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in srgb, var(--muted) 30%, transparent) 4px 6px);
    border-radius: 4px;
  }
  .head {
    position: absolute;
    top: 6px;
    width: 2px;
    height: 24px;
    margin-left: -1px;
    background: var(--text);
    border-radius: 1px;
    pointer-events: none;
  }
  .handle {
    position: absolute;
    top: 8px;
    width: 10px;
    height: 20px;
    margin-left: -5px;
    border-radius: 3px;
    background: var(--signal);
    cursor: ew-resize;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
  }
  .speed {
    display: flex;
    gap: 2px;
    padding: 3px;
    border-radius: 8px;
    background: var(--surface-2);
    font-size: 12px;
  }
  .speed button {
    height: 24px;
    padding: 0 8px;
  }
  .speed button.on {
    background: var(--raised);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  }
  .info {
    margin: 0;
    line-height: 1.6;
  }
  .sep-dot {
    margin: 0 4px;
  }
  button.link {
    font-size: 12px;
    color: var(--signal);
  }
  button.link.danger {
    color: var(--muted);
  }
  button.link.danger:hover {
    color: var(--fail);
  }
  .empty {
    color: var(--muted);
    text-align: center;
    margin-top: 80px;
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
  @media (max-width: 720px) {
    header {
      flex-wrap: wrap;
    }
    .controls {
      flex-wrap: wrap;
    }
  }
</style>
