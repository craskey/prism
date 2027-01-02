// Copying a capture from the Library or the toolbar menu.

import { exportPng, type Doc } from '@/editor/doc';
import type { Capture } from './captures';
import { forClipboard } from './prefs';

// Exports with edits applied, so what you copy is what you see (and what's hidden stays hidden).
export async function rendered(c: Capture, withFrame = true): Promise<Blob> {
  if (!c.edit || (!c.edit.layers.length && !c.edit.crop && !(withFrame && c.edit.frame))) return c.blob;
  const bmp = await createImageBitmap(c.blob);
  try {
    return await exportPng(bmp, c.edit as Doc, withFrame);
  } finally {
    bmp.close();
  }
}

export async function copyImage(c: Capture) {
  const png = rendered(c).then((b) => forClipboard(b, c.scale ?? c.env.dpr ?? 1));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}
