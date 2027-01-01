<script lang="ts">
  // The star on a picture in the Library: solid when it's a favourite.
  let { on, onclick }: { on: boolean; onclick: () => void } = $props();

  // The picture underneath has clicks of its own.
  const stay = (e: Event) => e.stopPropagation();
</script>

<button
  class="star"
  class:on
  onclick={(e) => (stay(e), onclick())}
  ondblclick={stay}
  aria-pressed={on}
  aria-label="Favourite"
  title={on ? 'Remove from favourites (F)' : 'Add to favourites (F)'}
>
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m8 1.8 1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" /></svg>
</button>

<style>
  .star {
    all: unset;
    cursor: pointer;
    position: absolute;
    top: 8px;
    right: 8px;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 6px;
    background: rgba(14, 14, 18, 0.72);
    color: #ececf1;
    opacity: 0; /* shown by the card on hover */
    transition: opacity var(--base) var(--ease);
  }
  .star:hover {
    background: rgba(14, 14, 18, 0.95);
  }
  .star:focus-visible {
    opacity: 1;
    outline: 2px solid var(--signal);
    outline-offset: 2px;
  }
  .star.on {
    opacity: 1;
    color: #ffc53d;
  }
  svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linejoin: round;
  }
  .on svg {
    fill: currentColor;
  }
</style>
