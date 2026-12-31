// Zooming the viewer's image, and moving around it.

import { clampZoom, fitScale, pinchFactor } from '@/lib/fit';
import type { View } from './viewer';

export type Point = { x: number; y: number }; // in the window, like clientX / clientY

const CLICK_ZOOM = 2;
const KEY_ZOOM = 1.25;
const DRAG_START = 4; // px the pointer moves before a press counts as a drag, not a click

export const zoomIn = (view: View) => zoomTo(view, view.zoom * KEY_ZOOM);
export const zoomOut = (view: View) => zoomTo(view, view.zoom / KEY_ZOOM);
export const resetZoom = (view: View) => zoomTo(view, 1);
export const toggleZoom = (view: View, point: Point) => zoomTo(view, isZoomed(view) ? 1 : CLICK_ZOOM, point);

export function zoomTo(view: View, zoom: number, point = windowCenter()) {
  const spot = spotAt(view.canvas, point);
  view.zoom = clampZoom(zoom);
  resizeImage(view);
  showZoomLevel(view);
  scrollSpotTo(view, spot, point);
}

// Chrome sends a trackpad pinch as many small wheel events with ctrlKey set, the same as Ctrl + wheel.
const isPinch = (e: WheelEvent) => e.ctrlKey;

export function pinchToZoom(view: View) {
  const onWheel = (e: WheelEvent) => {
    if (!isPinch(e)) return;
    e.preventDefault(); // or the browser zooms the whole page
    zoomTo(view, view.zoom * pinchFactor(e.deltaY), { x: e.clientX, y: e.clientY });
  };
  view.el.addEventListener('wheel', onWheel, { passive: false });
}

const windowCenter = (): Point => ({ x: innerWidth / 2, y: innerHeight / 2 });

// Where a point is in the image, from 0 (left, top) to 1 (right, bottom).
function spotAt(canvas: HTMLCanvasElement, point: Point): Point {
  const box = canvas.getBoundingClientRect();
  return { x: (point.x - box.left) / box.width, y: (point.y - box.top) / box.height };
}

function scrollSpotTo({ canvas, scroll }: View, spot: Point, point: Point) {
  const box = canvas.getBoundingClientRect();
  scroll.scrollLeft += box.left + spot.x * box.width - point.x;
  scroll.scrollTop += box.top + spot.y * box.height - point.y;
}

// By the percentage on screen: a pinch can stop at 100.2%, which looks like 100% and acts like it.
const percent = (view: View) => Math.round(view.zoom * 100);
const isZoomed = (view: View) => percent(view) > 100;

function showZoomLevel(view: View) {
  view.el.classList.toggle('zoomed', isZoomed(view));
  view.el.querySelector('.zoom')!.textContent = `${percent(view)}%`;
}

export function resizeImage({ canvas, imageScale, zoom }: View) {
  const image = { width: canvas.width / imageScale, height: canvas.height / imageScale };
  const room = { width: innerWidth - 48, height: innerHeight - 112 }; // minus the .scroll padding
  const size = fitScale(image, room) * zoom;
  canvas.style.width = `${image.width * size}px`;
  canvas.style.height = `${image.height * size}px`;
}

// ── moving around ──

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
    if (!isPinch(e) && !canScroll(scroll, e)) e.preventDefault();
  };
  el.addEventListener('wheel', onWheel, { passive: false });
}

function canScroll(scroll: HTMLElement, e: WheelEvent) {
  const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
  return sideways ? scroll.scrollWidth > scroll.clientWidth : scroll.scrollHeight > scroll.clientHeight;
}
