<script lang="ts">
  // One button, two sides: a click anywhere slides the menu's row between recent and favourites.
  // `note` takes the place of "Favourites" for a moment ("Copied").
  let { on, note, onclick }: { on: boolean; note: string; onclick: () => void } = $props();
</script>

<button class:on {onclick} role="switch" aria-checked={on} aria-label="Favourites" title={on ? 'Show recent' : 'Show favourites'}>
  <i aria-hidden="true"></i>
  <span class:current={!on}>Recent</span>
  <span class:current={on}>{note || 'Favourites'}</span>
</button>

<style>
  button {
    all: unset;
    cursor: pointer;
    position: relative;
    box-sizing: border-box;
    display: grid;
    grid-template-columns: 1fr 1fr;
    width: 100%;
    height: 24px;
    padding: 2px;
    border-radius: 7px;
    background: var(--surface-2);
    font-size: 12px;
    font-weight: 500;
  }
  button:focus-visible {
    outline: 2px solid var(--signal);
    outline-offset: 1px;
  }
  /* The part that slides. */
  i {
    position: absolute;
    inset: 2px 50% 2px 2px;
    border-radius: 5px;
    background: var(--raised);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
    transition: transform var(--slow) var(--ease);
  }
  .on i {
    transform: translateX(100%);
  }
  span {
    position: relative;
    display: grid;
    place-items: center;
    color: var(--muted);
    transition: color var(--slow) var(--ease);
  }
  button:hover span,
  .current {
    color: var(--text);
  }
</style>
