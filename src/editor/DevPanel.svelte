<script lang="ts">
  // Console + network as they were when the screenshot was taken (SPEC §9). Reads like DevTools:
  // a console list with levels and stacks, a network table with a timing bar; click a request for
  // its headers, payload and response. Everything here was masked before it was stored.
  import { consoleText, isFailed, summaryMarkdown, toHar, type ConsoleLevel, type DevSnapshot, type NetEntry } from '@/lib/devsnap';
  import { saveImage } from '@/lib/download';

  import { untrack } from 'svelte';

  let { snap, name, onclose, flash }: { snap: DevSnapshot; name: string; onclose: () => void; flash: (m: string) => void } = $props();

  // Opens where the trouble is: console errors first, else failed requests, else everything.
  const start = untrack(() => snap.counts);
  let tab = $state<'console' | 'network'>(start.errors || !start.failed ? 'console' : 'network');
  let levels = $state<Record<ConsoleLevel, boolean>>({ error: true, warn: true, info: true, log: true, debug: false });
  let netFilter = $state<'all' | 'api' | 'failed'>(start.failed ? 'failed' : 'all');
  let open = $state<number | null>(null); // console row with its stack shown
  let picked = $state<NetEntry | null>(null);
  let detail = $state<'headers' | 'payload' | 'response'>('headers');

  const shownConsole = $derived(snap.console.filter((c) => levels[c.level]));
  const shownNet = $derived(
    snap.network.filter((n) => (netFilter === 'failed' ? isFailed(n) : netFilter === 'api' ? n.type === 'fetch' || n.type === 'xhr' : true)),
  );
  // The timing bar spans from the first request to the capture moment.
  const t0 = $derived(Math.min(...snap.network.map((n) => n.start), snap.at));
  const span = $derived(Math.max(1, snap.at - t0));

  const ago = (t: number) => {
    const s = (snap.at - t) / 1000;
    return s < 1 ? 'at capture' : s < 60 ? `${s.toFixed(1)} s before` : `${Math.round(s / 60)} min before`;
  };
  const kb = (b: number) => (b < 0 ? '—' : b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} kB` : `${(b / 1048576).toFixed(1)} MB`);
  const nameOf = (url: string) => {
    try {
      const u = new URL(url);
      return (u.pathname.split('/').filter(Boolean).pop() ?? u.host) + u.search;
    } catch {
      return url;
    }
  };
  const fileOf = (src?: string) => src?.replace(/^.*\/([^/]+:\d+)(:\d+)?$/, '$1') ?? '';
  const pretty = (s?: string) => {
    if (!s) return '';
    try {
      return JSON.stringify(JSON.parse(s), null, 2);
    } catch {
      return s;
    }
  };

  async function copySummary() {
    await navigator.clipboard.writeText(summaryMarkdown(snap));
    flash('Copied errors and failed requests. Paste into an issue.');
  }
  async function copyConsole() {
    await navigator.clipboard.writeText(consoleText(snap));
    flash('Console copied.');
  }
  async function saveHar() {
    const blob = new Blob([JSON.stringify(toHar(snap), null, 2)], { type: 'application/json' });
    await saveImage(blob, `${name}.har`);
    flash(`Saved “${name}.har”. Open it in DevTools → Network → Import.`);
  }
</script>

<section class="dev" aria-label="Console and network">
  <div class="bar">
    <div class="tabs" role="tablist">
      <button role="tab" aria-selected={tab === 'console'} class:on={tab === 'console'} onclick={() => (tab = 'console')}>
        Console <span class="n" class:bad={snap.counts.errors}>{snap.counts.errors ? `${snap.counts.errors} ✕` : snap.console.length}</span>
      </button>
      <button role="tab" aria-selected={tab === 'network'} class:on={tab === 'network'} onclick={() => (tab = 'network')}>
        Network <span class="n" class:bad={snap.counts.failed}>{snap.counts.failed ? `${snap.counts.failed} failed` : snap.network.length}</span>
      </button>
    </div>
    {#if tab === 'console'}
      <div class="chips" role="group" aria-label="Levels">
        {#each [['error', 'Errors'], ['warn', 'Warnings'], ['info', 'Info'], ['log', 'Logs'], ['debug', 'Verbose']] as [l, label] (l)}
          <button class:on={levels[l as ConsoleLevel]} aria-pressed={levels[l as ConsoleLevel]} onclick={() => (levels[l as ConsoleLevel] = !levels[l as ConsoleLevel])}>{label}</button>
        {/each}
      </div>
    {:else}
      <div class="chips" role="radiogroup" aria-label="Requests">
        {#each [['all', 'All'], ['api', 'Fetch/XHR'], ['failed', 'Failed']] as [f, label] (f)}
          <button class:on={netFilter === f} role="radio" aria-checked={netFilter === f} onclick={() => ((netFilter = f as typeof netFilter), (picked = null))}>{label}</button>
        {/each}
      </div>
    {/if}
    <div class="out">
      <button onclick={copySummary} title="Errors and failed requests as Markdown">Copy for issue</button>
      {#if tab === 'console'}<button onclick={copyConsole}>Copy console</button>{:else}<button onclick={saveHar} title="Opens in Chrome DevTools: Network → Import">Save HAR</button>{/if}
      <button class="x" onclick={onclose} aria-label="Close" title="Close (Esc)">✕</button>
    </div>
  </div>

  <div class="body">
    {#if tab === 'console'}
      {#if !shownConsole.length}
        <p class="empty">{snap.console.length ? 'Nothing at these levels.' : 'The console was empty.'}</p>
      {:else}
        <ol class="console">
          {#each shownConsole as c, i (i)}
            <li class={c.level}>
              <button class="row" onclick={() => (open = open === i ? null : i)} disabled={!c.stack} aria-expanded={c.stack ? open === i : undefined}>
                <span class="lvl" aria-label={c.level}>{c.level === 'error' ? '✕' : c.level === 'warn' ? '⚠' : c.level === 'info' ? 'ℹ' : ''}</span>
                <span class="msg">{c.origin ? `[${c.origin}] ` : ''}{c.text}</span>
                <span class="src" title={c.source}>{fileOf(c.source)}</span>
                <span class="ago">{ago(c.at)}</span>
              </button>
              {#if open === i && c.stack}<pre class="stack">{c.stack}</pre>{/if}
            </li>
          {/each}
        </ol>
      {/if}
    {:else}
      <div class="net" class:split={!!picked}>
        <div class="table" role="table" aria-label="Requests">
          <div class="tr th" role="row">
            <span role="columnheader">Name</span><span role="columnheader">Status</span><span role="columnheader">Method</span><span role="columnheader">Type</span><span role="columnheader">Size</span><span role="columnheader">Time</span><span role="columnheader">Waterfall</span>
          </div>
          {#if !shownNet.length}
            <p class="empty">{snap.network.length ? 'No requests match.' : 'No requests were recorded (DevTools records from when it opens).'}</p>
          {/if}
          {#each shownNet as n, i (i)}
            <button class="tr" role="row" class:failed={isFailed(n)} class:on={picked === n} onclick={() => ((picked = picked === n ? null : n), (detail = n.response && isFailed(n) ? 'response' : 'headers'))} title={n.url}>
              <span class="name">{nameOf(n.url)}</span>
              <span>{n.status || n.error || '(failed)'}</span>
              <span>{n.method}</span>
              <span>{n.type}</span>
              <span>{kb(n.size)}</span>
              <span>{n.time} ms</span>
              <span class="wf"><i style="left:{((n.start - t0) / span) * 100}%;width:{Math.max(0.6, (n.time / span) * 100)}%"></i></span>
            </button>
          {/each}
        </div>
        {#if picked}
          <div class="detail">
            <div class="dtabs" role="tablist">
              {#each [['headers', 'Headers'], ['payload', 'Payload'], ['response', 'Response']] as [d, label] (d)}
                <button role="tab" class:on={detail === d} aria-selected={detail === d} onclick={() => (detail = d as typeof detail)} disabled={(d === 'payload' && !picked.payload) || (d === 'response' && !picked.response)}>{label}</button>
              {/each}
              <button class="x" onclick={() => (picked = null)} aria-label="Close details">✕</button>
            </div>
            {#if detail === 'headers'}
              <dl>
                <dt>URL</dt><dd class="mono">{picked.url}</dd>
                <dt>Status</dt><dd>{picked.status || picked.error} {picked.statusText}</dd>
                <dt>Started</dt><dd>{ago(picked.start)} capture</dd>
              </dl>
              <h4>Response headers</h4>
              <dl>{#each picked.resHeaders as [k, v] (k + v)}<dt>{k}</dt><dd class="mono">{v}</dd>{/each}</dl>
              <h4>Request headers</h4>
              <dl>{#each picked.reqHeaders as [k, v] (k + v)}<dt>{k}</dt><dd class="mono">{v}</dd>{/each}</dl>
              <p class="note">Cookies and authorization headers are never stored.</p>
            {:else if detail === 'payload'}
              <pre>{pretty(picked.payload)}</pre>
            {:else}
              <pre>{pretty(picked.response)}</pre>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </div>
</section>

<style>
  .dev {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--surface);
    border-top: 1px solid var(--line);
    font-size: 12px;
  }
  button {
    all: unset;
    cursor: pointer;
    box-sizing: border-box;
  }
  button:disabled {
    cursor: default;
  }
  button:focus-visible {
    outline: 2px solid var(--signal);
    outline-offset: -2px;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--line);
  }
  .tabs {
    display: flex;
    gap: 2px;
  }
  .tabs button {
    padding: 5px 10px;
    border-radius: 6px;
    font-weight: 500;
  }
  .tabs button.on {
    background: var(--surface-2);
  }
  .n {
    margin-left: 4px;
    color: var(--muted);
    font-weight: 400;
  }
  .n.bad {
    color: var(--fail);
    font-weight: 600;
  }
  .chips {
    display: flex;
    gap: 2px;
  }
  .chips button {
    padding: 3px 8px;
    border-radius: 999px;
    color: var(--muted);
  }
  .chips button.on {
    background: color-mix(in srgb, var(--signal) 16%, transparent);
    color: var(--signal);
  }
  .out {
    margin-left: auto;
    display: flex;
    gap: 4px;
  }
  .out button {
    padding: 5px 10px;
    border-radius: 6px;
    background: var(--surface-2);
    font-weight: 500;
  }
  .out button:hover {
    background: var(--line);
  }
  .out .x,
  .dtabs .x {
    background: none;
    color: var(--muted);
    padding: 5px 8px;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  .empty {
    color: var(--muted);
    padding: 16px;
    margin: 0;
  }
  .console {
    list-style: none;
    margin: 0;
    padding: 0;
    font-family: var(--mono);
  }
  .console li {
    border-bottom: 1px solid color-mix(in srgb, var(--line) 60%, transparent);
  }
  .console li.error {
    background: color-mix(in srgb, var(--fail) 8%, transparent);
    color: var(--fail);
  }
  .console li.warn {
    background: color-mix(in srgb, #f5a524 10%, transparent);
    color: color-mix(in srgb, #f5a524 70%, var(--text));
  }
  .console li.debug {
    color: var(--muted);
  }
  .row {
    display: grid;
    grid-template-columns: 16px 1fr auto auto;
    gap: 8px;
    width: 100%;
    padding: 4px 10px;
    align-items: baseline;
  }
  .row:not(:disabled):hover {
    background: color-mix(in srgb, var(--text) 4%, transparent);
  }
  .msg {
    white-space: pre-wrap;
    word-break: break-word;
  }
  .src {
    color: var(--muted);
    text-decoration: underline;
    text-decoration-color: color-mix(in srgb, var(--muted) 40%, transparent);
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ago {
    color: var(--muted);
    white-space: nowrap;
    font-family: system-ui, sans-serif;
    font-size: 11px;
  }
  .stack {
    margin: 0;
    padding: 2px 10px 8px 34px;
    white-space: pre-wrap;
    opacity: 0.85;
  }
  .net {
    display: grid;
    grid-template-columns: 1fr;
    height: 100%;
  }
  .net.split {
    grid-template-columns: minmax(0, 1fr) minmax(280px, 42%);
  }
  .table {
    overflow: auto;
    min-height: 0;
  }
  .tr {
    display: grid;
    grid-template-columns: minmax(140px, 2fr) 70px 60px 70px 70px 70px minmax(100px, 1.4fr);
    gap: 8px;
    width: 100%;
    padding: 4px 10px;
    border-bottom: 1px solid color-mix(in srgb, var(--line) 60%, transparent);
    align-items: center;
  }
  .tr span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .th {
    position: sticky;
    top: 0;
    background: var(--surface);
    color: var(--muted);
    font-weight: 500;
    z-index: 1;
  }
  button.tr:hover {
    background: color-mix(in srgb, var(--text) 4%, transparent);
  }
  button.tr.on {
    background: color-mix(in srgb, var(--signal) 14%, transparent);
  }
  .tr.failed {
    color: var(--fail);
  }
  .wf {
    position: relative;
    height: 10px;
  }
  .wf i {
    position: absolute;
    top: 2px;
    height: 6px;
    border-radius: 2px;
    background: var(--signal);
    opacity: 0.7;
  }
  .tr.failed .wf i {
    background: var(--fail);
  }
  .detail {
    border-left: 1px solid var(--line);
    overflow: auto;
    min-height: 0;
    padding: 0 12px 12px;
  }
  .dtabs {
    position: sticky;
    top: 0;
    display: flex;
    gap: 2px;
    padding: 6px 0;
    background: var(--surface);
  }
  .dtabs button {
    padding: 4px 10px;
    border-radius: 6px;
  }
  .dtabs button.on {
    background: var(--surface-2);
    font-weight: 500;
  }
  .dtabs button:disabled {
    opacity: 0.4;
  }
  .dtabs .x {
    margin-left: auto;
  }
  h4 {
    margin: 12px 0 4px;
    font-size: 12px;
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 2px 12px;
    margin: 0;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
    word-break: break-all;
  }
  .mono,
  pre {
    font-family: var(--mono);
  }
  pre {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .note {
    color: var(--muted);
    margin-top: 12px;
  }
</style>
