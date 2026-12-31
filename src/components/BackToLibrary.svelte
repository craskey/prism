<script lang="ts">
  // The way back from the editor, a flow or a video: to all your captures, in the same tab.

  // `before` runs first, for a page with something left to save.
  let { before }: { before?: () => Promise<void> } = $props();

  async function goBack() {
    await before?.();
    await browser.runtime.sendMessage({ to: 'bg', type: 'open-library' });
  }
</script>

<button onclick={goBack} title="Back to all your captures">
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 3.5 5 8l4.5 4.5" /></svg>
  <img src="/icon/32.png" alt="" width="20" height="20" />
  Library
</button>

<style>
  button {
    all: unset;
    cursor: pointer;
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 10px 0 6px;
    border-radius: 6px;
    font-weight: 500;
    background: var(--surface-2);
    transition: background var(--fast) var(--ease);
  }
  button:hover {
    background: var(--line);
  }
  button:focus-visible {
    outline: 2px solid var(--signal);
    outline-offset: 2px;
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
</style>
