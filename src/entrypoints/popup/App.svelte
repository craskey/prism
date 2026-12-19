<script lang="ts">
  import { onMount } from 'svelte';
  import { displayTitle, listCaptures, type Capture } from '@/lib/captures';

  // The toolbar menu. The keyboard shortcut still captures directly; this is for mouse users and
  // for getting back to recent captures and the Library.

  const RECENT = 4;
  let recent = $state<Capture[]>([]);
  let thumbs = $state<Record<string, string>>({});
  let blocked = $state(false); // Chrome doesn't let extensions capture this page
  let shortcut = $state(''); // the capture shortcut as you've set it, in Chrome's own notation

  async function capture(mode: 'area' | 'visible' | 'full') {
    if (blocked) return;
    await browser.runtime.sendMessage({ to: 'bg', type: 'menu-capture', mode });
    window.close();
  }

  async function openLibrary() {
    await browser.runtime.sendMessage({ to: 'bg', type: 'open-library' });
    window.close();
  }

  async function edit(c: Capture) {
    await browser.runtime.sendMessage({ to: 'bg', type: 'open-capture', id: c.id });
    window.close();
  }

  function onKey(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'enter' || k === 's') void capture('area');
    else if (k === 'v') void capture('visible');
    else if (k === 'f') void capture('full');
    else if (k === 'l') void openLibrary();
    else return;
    e.preventDefault();
  }

  onMount(async () => {
    shortcut = (await browser.commands.getAll()).find((c) => c.name === 'open-overlay')?.shortcut ?? '';
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    blocked = !tab?.url || !/^(https?|file):/.test(tab.url);
    recent = (await listCaptures()).filter((c) => !c.deletedAt).slice(0, RECENT);
    thumbs = Object.fromEntries(recent.map((c) => [c.id, URL.createObjectURL(c.thumb ?? c.blob)]));
  });
</script>

<svelte:window onkeydown={onKey} />

<main>
  <header><img src="/icon/32.png" alt="" width="18" height="18" /> Prism</header>

  <nav aria-label="Capture">
    <button onclick={() => capture('area')} disabled={blocked}>
      <svg viewBox="0 0 16 16"><path d="M2 5V3a1 1 0 0 1 1-1h2M11 2h2a1 1 0 0 1 1 1v2M14 11v2a1 1 0 0 1-1 1h-2M5 14H3a1 1 0 0 1-1-1v-2" /></svg>
      Capture…{#if shortcut}<kbd>{shortcut}</kbd>{/if}
    </button>
    <button onclick={() => capture('visible')} disabled={blocked}>
      <svg viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><path d="M1.5 5.5h13" /></svg>
      Visible area<kbd>V</kbd>
    </button>
    <button onclick={() => capture('full')} disabled={blocked}>
      <svg viewBox="0 0 16 16"><rect x="3" y="1.5" width="10" height="13" rx="1.5" /><path d="M8 5v5M5.8 8 8 10.2 10.2 8" /></svg>
      Full page<kbd>F</kbd>
    </button>
    {#if blocked}<p class="note">Chrome doesn't let extensions capture this page. Try a regular website.</p>{/if}
  </nav>

  {#if recent.length}
    <section aria-label="Recent captures">
      <h2>Recent</h2>
      <div class="recent">
        {#each recent as c (c.id)}
          <button class="thumb" onclick={() => edit(c)} title="Edit: {displayTitle(c)}" aria-label="Edit {displayTitle(c)}">
            <img src={thumbs[c.id]} alt="" />
          </button>
        {/each}
      </div>
    </section>
  {/if}

  <nav aria-label="More">
    <button onclick={openLibrary}>
      <svg viewBox="0 0 16 16"><rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" /><rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" /></svg>
      Open Library<kbd>L</kbd>
    </button>
    <button onclick={() => (browser.tabs.create({ url: 'chrome://extensions/shortcuts' }), window.close())}>
      <svg viewBox="0 0 16 16"><rect x="1.5" y="4" width="13" height="8" rx="1.5" /><path d="M4 7h1M7 7h2M11 7h1M5 9.5h6" /></svg>
      Keyboard shortcuts…
    </button>
  </nav>
</main>

<style>
  main {
    width: 272px;
    padding: 8px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px 10px;
    font-weight: 600;
  }
  nav {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  nav + section,
  section + nav {
    border-top: 1px solid var(--line);
    margin-top: 6px;
    padding-top: 6px;
  }
  nav:last-child {
    border-top: 1px solid var(--line);
    margin-top: 6px;
    padding-top: 6px;
  }
  button {
    all: unset;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 34px;
    padding: 0 8px;
    border-radius: 6px;
    font-weight: 500;
    transition: background 80ms var(--ease);
  }
  button:hover:not(:disabled) {
    background: var(--surface-2);
  }
  button:focus-visible {
    outline: 2px solid var(--signal);
    outline-offset: -2px;
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  kbd {
    margin-left: auto;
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
    color: var(--muted);
  }
  .note {
    margin: 4px 8px 2px;
    font-size: 12px;
    color: var(--muted);
  }
  h2 {
    margin: 4px 8px 8px;
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
  }
  .recent {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
    padding: 0 4px 4px;
  }
  .thumb {
    height: 44px;
    padding: 0;
    border-radius: 6px;
    overflow: hidden;
    border: 1px solid var(--line);
    background: var(--surface-2);
  }
  .thumb:hover {
    border-color: var(--signal);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top;
  }
</style>
