// Draws the capture and gives it its size on screen.

import { fitScale } from '@/lib/fit';
import type { View } from './view';

// A canvas, not an <img>: page CSP can block blob: and data: images.
export async function drawImage(canvas: HTMLCanvasElement, blob: Blob) {
  const bmp = await createImageBitmap(blob);
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
}

export function resizeImage({ canvas, imageScale, zoom }: View) {
  const image = { width: canvas.width / imageScale, height: canvas.height / imageScale };
  const room = { width: innerWidth - 48, height: innerHeight - 112 }; // minus the .scroll padding
  const size = fitScale(image, room) * zoom;
  canvas.style.width = `${image.width * size}px`;
  canvas.style.height = `${image.height * size}px`;
}
