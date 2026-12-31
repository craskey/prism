// What is on screen while a capture is shown large.

export type View = {
  id: string; // the capture
  el: HTMLElement;
  scroll: HTMLElement;
  canvas: HTMLCanvasElement;
  imageScale: number; // image pixels per CSS pixel
  zoom: number; // 1 fits the window, 2 is twice that
};

const HTML = `<div class="scroll" tabindex="0"><canvas></canvas></div>
<div class="tools"><button class="zoom" data-v="reset" title="Reset zoom (0)">100%</button><button data-v="edit">Edit <kbd>E</kbd></button><button data-v="close">Close <kbd>esc</kbd></button></div>`;

export function createView(id: string, imageScale: number): View {
  const el = createElement();
  const scroll = el.querySelector<HTMLElement>('.scroll')!;
  const canvas = el.querySelector('canvas')!;
  return { id, el, scroll, canvas, imageScale, zoom: 1 };
}

function createElement() {
  const el = document.createElement('div');
  el.className = 'viewer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Screenshot');
  el.innerHTML = HTML;
  return el;
}
