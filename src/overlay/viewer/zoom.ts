// Zoom in and out, keeping the spot you point at in place.

import { clampZoom } from '@/lib/fit';
import { resizeImage } from './image';
import type { View } from './view';

export type Point = { x: number; y: number }; // in the window, like clientX / clientY

const CLICK_ZOOM = 2;
const KEY_ZOOM = 1.25;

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

const percent = (view: View) => Math.round(view.zoom * 100);
const isZoomed = (view: View) => percent(view) > 100;

function showZoomLevel(view: View) {
  view.el.classList.toggle('zoomed', isZoomed(view));
  view.el.querySelector('.zoom')!.textContent = `${percent(view)}%`;
}
