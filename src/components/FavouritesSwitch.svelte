<script lang="ts">
  // One star that switches the menu's row of pictures: off is recent, on is favourites.
  let { on, onclick }: { on: boolean; onclick: () => void } = $props();
</script>

<button class:on {onclick} role="switch" aria-checked={on} aria-label="Favourites" title={on ? 'Show recent' : 'Show favourites'}>
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m8 1.8 1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" /></svg>
</button>

<style>
  button {
    all: unset;
    cursor: pointer;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 6px;
    color: var(--muted);
    transition:
      background var(--fast) var(--ease),
      color var(--base) var(--ease);
  }
  button:hover {
    background: var(--surface-2);
    color: var(--text);
  }
  button:focus-visible {
    outline: 2px solid var(--signal);
  }
  svg {
    width: 15px;
    height: 15px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linejoin: round;
  }
  button.on {
    color: #f0a800;
  }
  .on svg {
    fill: currentColor;
  }
</style>
