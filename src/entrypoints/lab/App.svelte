<script lang="ts">
  import { onMount } from 'svelte';
  import type { SpikeEntry } from '@/lib/messages';
  import { clearLog, listLog } from '@/lib/store';
  import { getCapture, latestCapture } from '@/lib/captures';

  const BUDGET: Partial<Record<SpikeEntry['spike'], string>> = {
    latency: '< 150 ms',
    'full-page-A': '< 3 s / 10 screens',
    'full-page-B': '< 3 s / 10 screens',
    clipboard: 'must succeed',
    element: 'all frames',
  };

  let entries = $state<SpikeEntry[]>([]);
  let preview = $state<string | null>(null);
  let allSites = $state(false);
  let copied = $state(false);

  async function refresh() {
    entries = (await listLog()).sort((a, b) => b.at - a.at);
    // "Edit" opens this page with a capture id in the hash; otherwise show the newest capture.
    const id = location.hash.slice(1);
    const blob = (id ? await getCapture(id) : await latestCapture())?.blob;
    if (preview) URL.revokeObjectURL(preview);
    preview = blob ? URL.createObjectURL(blob) : null;
    allSites = await browser.permissions.contains({ origins: ['<all_urls>'] });
  }

  async function grant() {
    allSites = await browser.permissions.request({ origins: ['<all_urls>'] });
  }

  async function clear() {
    await clearLog();
    await refresh();
  }

  async function copyReport() {
    const rows = entries
      .map((e) => `| ${new Date(e.at).toLocaleTimeString()} | ${e.spike} | ${e.ok ? 'pass' : 'FAIL'} | ${e.ms ?? ''} | ${e.detail} | ${e.url ?? ''} |`)
      .join('\n');
    const ua = navigator.userAgent;
    await navigator.clipboard.writeText(
      `### Prism week-1 results\n${ua} · ${devicePixelRatio}x\n\n| time | spike | result | ms | detail | url |\n|---|---|---|---|---|---|\n${rows}`,
    );
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }

  onMount(() => {
    refresh();
    const id = setInterval(refresh, 2000);
    return () => clearInterval(id);
  });
</script>

<main>
  <header>
    <h1><i></i>Prism · Week-1 results</h1>
    <div class="actions">
      {#if !allSites}
        <button onclick={grant} title="Needed to inject into cross-origin iframes (risk R4)">Grant all-sites access</button>
      {:else}
        <span class="ok">All-sites access granted</span>
      {/if}
      <button onclick={copyReport}>{copied ? 'Copied' : 'Copy report'}</button>
      <button class="quiet" onclick={clear}>Clear</button>
    </div>
  </header>

  <section class="grid">
    <div class="table">
      <table>
        <thead>
          <tr><th>Time</th><th>Test</th><th>Result</th><th>ms</th><th>Budget</th><th>Detail</th></tr>
        </thead>
        <tbody>
          {#each entries as e (e.id)}
            <tr>
              <td class="mono">{new Date(e.at).toLocaleTimeString()}</td>
              <td>{e.spike}</td>
              <td><span class="pill" class:fail={!e.ok}>{e.ok ? 'pass' : 'fail'}</span></td>
              <td class="mono">{e.ms ?? '—'}</td>
              <td class="muted">{BUDGET[e.spike] ?? ''}</td>
              <td class="detail" title={e.url}>{e.detail}</td>
            </tr>
          {:else}
            <tr><td colspan="6" class="empty">No results yet. Open a test page and press Alt+Shift+S.</td></tr>
          {/each}
        </tbody>
      </table>
    </div>

    <aside>
      <h2>Latest capture</h2>
      {#if preview}
        <div class="preview"><img src={preview} alt="Latest capture" /></div>
      {:else}
        <p class="muted">Nothing captured yet.</p>
      {/if}
    </aside>
  </section>
</main>

<style>
  main {
    max-width: 1400px;
    margin: 0 auto;
    padding: 24px 16px 48px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
    margin-bottom: 24px;
  }
  h1 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: 20px;
    font-weight: 600;
  }
  h1 i {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--signal);
  }
  h2 {
    margin: 0 0 12px;
    font-size: 13px;
    font-weight: 500;
    color: var(--muted);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  button {
    all: unset;
    cursor: pointer;
    height: 32px;
    padding: 0 12px;
    border-radius: 6px;
    background: var(--signal);
    color: var(--on-signal);
    font-weight: 500;
    transition: opacity 80ms var(--ease);
  }
  button:hover {
    opacity: 0.9;
  }
  button:focus-visible {
    outline: 2px solid var(--signal);
    outline-offset: 2px;
  }
  button.quiet {
    background: var(--surface-2);
    color: var(--text);
  }
  .ok {
    color: var(--muted);
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 360px;
    gap: 24px;
  }
  @media (max-width: 900px) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
  .table {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 10px;
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    padding: 8px 12px;
    text-align: left;
    border-bottom: 1px solid var(--line);
    vertical-align: top;
  }
  th {
    font-weight: 500;
    color: var(--muted);
    font-size: 12px;
  }
  tr:last-child td {
    border-bottom: 0;
  }
  .mono {
    font-family: var(--mono);
    font-size: 12px;
    white-space: nowrap;
  }
  .muted {
    color: var(--muted);
  }
  .detail {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--muted);
  }
  .empty {
    padding: 32px 12px;
    text-align: center;
    color: var(--muted);
  }
  .pill {
    display: inline-block;
    padding: 1px 8px;
    border-radius: 10px;
    font-size: 12px;
    font-weight: 500;
    background: color-mix(in srgb, var(--pass) 16%, transparent);
    color: var(--pass);
  }
  .pill.fail {
    background: color-mix(in srgb, var(--fail) 16%, transparent);
    color: var(--fail);
  }
  .preview {
    max-height: 70vh;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--surface);
  }
  .preview img {
    display: block;
    width: 100%;
  }
</style>
