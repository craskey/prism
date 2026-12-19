<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import { getCapture, type Capture } from '@/lib/captures';
  import { caption, getFlow, putFlow, type Flow, type Outcome } from '@/lib/flows';
  import { flowGif, flowHtml, flowMarkdown, renderStep, stitchFlow } from '@/lib/flow-export';
  import { fileName } from '@/lib/captures';
  import { saveImage } from '@/lib/download';
  import { forClipboard } from '@/lib/prefs';

  let flow = $state<Flow | null>(null);
  let missing = $state(false);
  let captures = $state(new Map<string, Capture>());
  let images = $state<Record<string, string>>({});
  let toast = $state('');
  let renaming = $state(false);
  let nameDraft = $state('');

  const passed = $derived(flow?.steps.filter((s) => s.outcome === 'pass').length ?? 0);
  const failed = $derived(flow?.steps.filter((s) => s.outcome === 'fail').length ?? 0);
  const site = $derived.by(() => {
    try {
      return flow?.startUrl ? new URL(flow.startUrl).host : '';
    } catch {
      return '';
    }
  });

  function flash(msg: string) {
    toast = msg;
    setTimeout(() => toast === msg && (toast = ''), 1800);
  }

  async function save(next: Flow) {
    flow = next;
    await putFlow($state.snapshot(next) as Flow);
  }

  // Same mark again clears it, as in the pill.
  const mark = (i: number, o: Outcome) =>
    save({ ...flow!, steps: flow!.steps.map((s, j) => (j === i ? { ...s, outcome: s.outcome === o ? undefined : o } : s)) });

  const removeStep = (i: number) => save({ ...flow!, steps: flow!.steps.filter((_, j) => j !== i) });

  function startRename() {
    nameDraft = flow?.name ?? '';
    renaming = true;
  }

  async function finishRename(keep: boolean) {
    if (!renaming) return;
    renaming = false;
    if (keep && nameDraft.trim() && nameDraft.trim() !== flow!.name) {
      await save({ ...flow!, name: nameDraft.trim() });
      document.title = `${flow!.name} · Prism`;
    }
  }

  async function copyImage() {
    try {
      const blob = stitchFlow($state.snapshot(flow) as Flow, captures);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      flash('Copied the whole flow as one image.');
    } catch (e) {
      flash(`Not copied: ${String(e)}`);
    }
  }

  // Clipboards can't hold GIFs, so this one is saved; drag it into Slack, Linear or GitHub.
  let makingGif = $state(false);
  async function saveGif() {
    if (makingGif) return;
    makingGif = true;
    try {
      const name = fileName({ title: flow!.name || 'Flow', pageTitle: '', domain: '' }).replace(/\.png$/, '.gif');
      await saveImage(await flowGif($state.snapshot(flow) as Flow, captures), name);
      flash(`Saved “${name}”. Drag it into a chat or an issue.`);
    } finally {
      makingGif = false;
    }
  }

  async function copySteps() {
    const f = $state.snapshot(flow) as Flow;
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': new Blob([flowMarkdown(f)], { type: 'text/plain' }),
        'text/html': new Blob([flowHtml(f)], { type: 'text/html' }),
      }),
    ]);
    flash('Copied the steps. Paste into an issue or a doc.');
  }

  async function copyStep(c: Capture) {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': renderStep(c).then(async (b) => {
      const canvas = new OffscreenCanvas(b.width, b.height);
      canvas.getContext('2d')!.drawImage(b, 0, 0);
      b.close();
      return forClipboard(await canvas.convertToBlob({ type: 'image/png' }), c.scale ?? 1);
    }) })]);
    flash('Copied. Paste anywhere.');
  }

  const editStep = (c: Capture) => window.open(browser.runtime.getURL(`/editor.html#${c.id}`), '_blank');
  const bold = (md: string) => md.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]!).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

  onMount(async () => {
    const f = await getFlow(location.hash.slice(1));
    if (!f || f.deletedAt) return void (missing = true);
    flow = f;
    document.title = `${f.name || 'Flow'} · Prism`;
    const list = (await Promise.all(f.steps.map((s) => getCapture(s.captureId)))).filter(Boolean) as Capture[];
    captures = new Map(list.map((c) => [c.id, c]));
    // Thumbnails first (instant), then full-size views with edits applied as they render.
    images = Object.fromEntries(list.map((c) => [c.id, URL.createObjectURL(c.thumb ?? c.blob)]));
    for (const c of list) {
      const b = await renderStep(c);
      const canvas = new OffscreenCanvas(b.width, b.height);
      canvas.getContext('2d')!.drawImage(b, 0, 0);
      b.close();
      images = { ...images, [c.id]: URL.createObjectURL(await canvas.convertToBlob({ type: 'image/png' })) };
    }
  });
</script>

<svelte:window
  onkeydown={(e) => {
    if (renaming || e.target instanceof HTMLInputElement) return;
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'c') return void (e.preventDefault(), copySteps());
    if ((e.metaKey || e.ctrlKey) && e.key === 'c' && !getSelection()?.toString()) return void (e.preventDefault(), copyImage());
  }}
/>

<div class="page">
  <header>
    <div class="title">
      <img src="/icon/32.png" alt="" width="20" height="20" />
      {#if flow}
        <div>
          {#if renaming}
            <!-- svelte-ignore a11y_autofocus -->
            <input
              class="rename"
              bind:value={nameDraft}
              autofocus
              aria-label="Flow name"
              onkeydown={(e) => {
                if (e.key === 'Enter') finishRename(true);
                if (e.key === 'Escape') finishRename(false);
              }}
              onblur={() => finishRename(true)}
            />
          {:else}
            <button class="name" onclick={startRename} title="Rename">{flow.name || 'Flow'}</button>
          {/if}
          <span class="muted">
            {flow.steps.length} step{flow.steps.length === 1 ? '' : 's'}{site ? ` · ${site}` : ''} · {new Date(flow.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
            {#if passed}<span class="pass">· ✓ {passed} passed</span>{/if}
            {#if failed}<span class="fail">· ✗ {failed} failed</span>{/if}
          </span>
        </div>
      {/if}
    </div>
    {#if flow}
      <div class="actions">
        <button class="quiet" onclick={() => browser.runtime.sendMessage({ to: 'bg', type: 'open-library' })}>Library</button>
        <span class="sep"></span>
        <button class="quiet" onclick={() => window.print()} title="Save as a PDF guide">PDF</button>
        <button class="quiet" onclick={saveGif} disabled={makingGif} title="Save the flow as a looping GIF, one step per frame">{makingGif ? 'Making GIF…' : 'GIF'}</button>
        <button class="quiet" onclick={copySteps} title="Numbered steps as text (⇧⌘C)">Copy steps <kbd>⇧⌘C</kbd></button>
        <button class="primary" onclick={copyImage} title="The whole flow as one image (⌘C)">Copy image <kbd>⌘C</kbd></button>
      </div>
    {/if}
  </header>

  <main>
    {#if missing}
      <p class="empty">This flow isn't here anymore.</p>
    {:else if flow}
      <ol class="steps">
        {#each flow.steps as s, i (s.captureId)}
          {@const c = captures.get(s.captureId)}
          <li class="step" class:pass={s.outcome === 'pass'} class:fail={s.outcome === 'fail'} style="--i:{Math.min(i, 8)}">
            <div class="head">
              <span class="n">{i + 1}</span>
              <div class="caption">
                <p>{@html bold(caption(s.actions) || (i === 0 ? 'Start' : 'No actions recorded'))}</p>
                {#if s.hint && s.outcome !== 'pass'}
                  <p class="hint" class:suggested={!s.outcome}>
                    {s.outcome === 'fail' ? '✗' : '✗ Suggested:'} “{s.hint}”
                  </p>
                {/if}
              </div>
              <div class="marks" role="group" aria-label="Step {i + 1} outcome">
                <button class:on={s.outcome === 'pass'} class="ok" onclick={() => mark(i, 'pass')} aria-pressed={s.outcome === 'pass'} aria-label="Passed" title="Passed">✓</button>
                <button class:on={s.outcome === 'fail'} class="no" onclick={() => mark(i, 'fail')} aria-pressed={s.outcome === 'fail'} aria-label="Failed" title="Failed">✗</button>
                <button class="more" onclick={() => removeStep(i)} title="Remove this step (the capture stays in your Library)" aria-label="Remove step">⌫</button>
              </div>
            </div>
            {#if c}
              <figure>
                <button class="shot" onclick={() => editStep(c)} title="Edit this step's capture">
                  <img src={images[c.id]} alt="Step {i + 1}" />
                </button>
                <figcaption>
                  <span class="muted">{s.url}</span>
                  <button class="link" onclick={() => copyStep(c)}>Copy</button>
                  <button class="link" onclick={() => editStep(c)}>Edit</button>
                </figcaption>
              </figure>
            {:else}
              <p class="muted gone">This step's capture was deleted.</p>
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
  </main>
</div>

{#if toast}<div class="toast" role="status" transition:fly={{ y: 8, duration: 120 }}>{toast}</div>{/if}

<style>
  .page {
    min-height: 100vh;
  }
  header {
    position: sticky;
    top: 0;
    z-index: 5;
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
  .pass {
    color: var(--pass);
  }
  .fail {
    color: var(--fail);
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
  button.quiet,
  button.primary {
    height: 32px;
    padding: 0 12px;
  }
  button.quiet {
    background: var(--surface-2);
  }
  button.quiet:hover {
    background: var(--line);
  }
  button.primary {
    background: var(--signal);
    color: var(--on-signal);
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
    justify-content: flex-start;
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
    max-width: 960px;
    margin: 0 auto;
    padding: 24px 16px 64px;
  }
  .steps {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 28px;
  }
  .step {
    animation: appear var(--slow) var(--ease) backwards;
    animation-delay: calc(var(--i) * 30ms);
  }
  @keyframes appear {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  .head {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    margin-bottom: 10px;
  }
  .n {
    flex: none;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-weight: 700;
    font-size: 13px;
    background: var(--signal);
    color: var(--on-signal);
  }
  .step.pass .n {
    background: var(--pass);
    color: #0e0e12;
  }
  .step.fail .n {
    background: var(--fail);
    color: #fff;
  }
  .caption {
    flex: 1;
    min-width: 0;
  }
  .caption p {
    margin: 3px 0 0;
    line-height: 1.45;
  }
  .caption :global(b) {
    font-weight: 600;
  }
  .hint {
    color: var(--fail);
    font-size: 13px;
  }
  .hint.suggested {
    opacity: 0.85;
    font-style: italic;
  }
  .marks {
    display: flex;
    gap: 4px;
  }
  .marks button {
    width: 30px;
    height: 28px;
    background: var(--surface-2);
  }
  .marks button:hover {
    background: var(--line);
  }
  .marks button.ok.on {
    background: color-mix(in srgb, var(--pass) 20%, transparent);
    color: var(--pass);
  }
  .marks button.no.on {
    background: color-mix(in srgb, var(--fail) 20%, transparent);
    color: var(--fail);
  }
  .marks button.more {
    color: var(--muted);
  }
  figure {
    margin: 0 0 0 40px;
  }
  .shot {
    display: block;
    border-radius: 10px;
    overflow: hidden;
    border: 1px solid var(--line);
    box-shadow: var(--shadow);
    cursor: zoom-in;
  }
  .shot img {
    display: block;
    width: 100%;
    height: auto;
  }
  figcaption {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 6px;
  }
  figcaption .muted {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button.link {
    font-size: 12px;
    color: var(--signal);
  }
  .gone {
    margin-left: 40px;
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
    figure {
      margin-left: 0;
    }
  }
  /* PDF guide: just the story. */
  @media print {
    :global(body) {
      background: #fff;
      color: #000;
    }
    header {
      position: static;
      border: 0;
      background: none;
    }
    .actions,
    .marks,
    figcaption button {
      display: none;
    }
    .step {
      break-inside: avoid;
      animation: none;
    }
    .shot {
      box-shadow: none;
    }
  }
</style>
