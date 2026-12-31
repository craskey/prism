// The viewer: a click on a thumbnail shows the capture large, on this page. Just for looking.

import { drawImage, resizeImage } from './image';
import { dragToMove, keepPageStill } from './move';
import { createView, type View } from './view';
import { resetZoom, toggleZoom, zoomIn, zoomOut } from './zoom';

type Options = {
  after: Element; // the viewer is added to the page after this element
  isPaused: () => boolean; // true while something else handles the keys
  onEdit: (id: string) => void;
};

export function createViewer({ after, isPaused, onEdit }: Options) {
  let view: View | null = null;

  function open(blob: Blob, id: string, imageScale: number) {
    close();
    const opened = createView(id, imageScale);
    view = opened;
    void drawImage(opened.canvas, blob).then(() => resizeImage(opened));
    listenToMouse(opened);
    after.after(opened.el);
    opened.scroll.focus(); // so the arrow keys and Page Down scroll it
  }

  function close() {
    view?.el.remove();
    view = null;
  }

  function edit() {
    if (view) onEdit(view.id);
    close();
  }

  function listenToMouse(view: View) {
    keepPageStill(view);
    const wasDragged = dragToMove(view);
    view.canvas.addEventListener('click', (e) => {
      if (!wasDragged()) toggleZoom(view, { x: e.clientX, y: e.clientY });
    });
    view.el.addEventListener('click', (e) => clickButton(view, e.target as Element));
  }

  function clickButton(view: View, target: Element) {
    const action = target.closest('button')?.dataset.v;
    const clickedOutside = target === view.scroll;
    if (action === 'edit') edit();
    else if (action === 'reset') resetZoom(view);
    else if (action === 'close' || clickedOutside) close();
  }

  // Returns whether the viewer used the key.
  function pressKey(view: View, e: KeyboardEvent): boolean {
    if (e.key === 'Escape') close();
    else if (e.key.toLowerCase() === 'e') edit();
    else if (e.key === '+' || e.key === '=') zoomIn(view);
    else if (e.key === '-') zoomOut(view);
    else if (e.key === '0') resetZoom(view);
    else if (e.key === 'Tab') moveFocus(view, e.shiftKey ? -1 : 1);
    else return false;
    return true;
  }

  function onKeydown(e: KeyboardEvent) {
    if (!view || isPaused() || e.metaKey || e.ctrlKey || e.altKey) return;
    e.stopImmediatePropagation(); // the page's own shortcuts stay quiet
    if (pressKey(view, e)) e.preventDefault();
  }

  window.addEventListener('keydown', onKeydown, true);
  window.addEventListener('resize', () => view && resizeImage(view));

  return { open, close };
}

// Focus stays inside the viewer.
function moveFocus({ el }: View, step: 1 | -1) {
  const stops = [...el.querySelectorAll<HTMLElement>('.scroll, button')];
  const at = stops.indexOf((el.getRootNode() as ShadowRoot).activeElement as HTMLElement);
  stops[(at + step + stops.length) % stops.length]!.focus();
}
