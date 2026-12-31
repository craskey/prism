// Moving around the image: drag it, or scroll without moving the page behind.

import type { View } from './view';

const DRAG_START = 4; // px the pointer moves before a press counts as a drag, not a click

type DragStart = { x: number; y: number; left: number; top: number };

// Returns whether the last press was a drag: the browser sends a click after a drag too.
export function dragToMove({ canvas, scroll }: View): () => boolean {
  let start: DragStart | null = null;
  let dragged = false;

  const press = (e: PointerEvent) => {
    if (e.button !== 0) return;
    dragged = false;
    start = { x: e.clientX, y: e.clientY, left: scroll.scrollLeft, top: scroll.scrollTop };
    canvas.setPointerCapture(e.pointerId); // keeps following outside the image
  };
  const move = (e: PointerEvent) => {
    if (!start) return;
    dragged ||= Math.hypot(e.clientX - start.x, e.clientY - start.y) >= DRAG_START;
    if (!dragged) return;
    canvas.classList.add('dragging');
    scroll.scrollLeft = start.left - (e.clientX - start.x);
    scroll.scrollTop = start.top - (e.clientY - start.y);
  };
  const release = () => {
    start = null;
    canvas.classList.remove('dragging');
  };

  canvas.addEventListener('pointerdown', press);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  return () => dragged;
}

export function keepPageStill({ el, scroll }: View) {
  const onWheel = (e: WheelEvent) => {
    if (!canScroll(scroll, e)) e.preventDefault();
  };
  el.addEventListener('wheel', onWheel, { passive: false });
}

function canScroll(scroll: HTMLElement, e: WheelEvent) {
  const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
  return sideways ? scroll.scrollWidth > scroll.clientWidth : scroll.scrollHeight > scroll.clientHeight;
}
