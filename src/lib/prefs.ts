// The few things Prism remembers about how you like to work. Local only.

export type EditorPrefs = { tool: string; color: string; sizeIndex: number; marker: string };

export type Prefs = {
  // Retina captures are 2× pixels; pasted as-is they show twice as big in Slack, Linear and docs.
  // Copies go out at screen size; the full-resolution original stays in the Library and in Save.
  copyAtScreenSize: boolean;
  editor: EditorPrefs | null;
};

const KEY = 'prefs';
const DEFAULTS: Prefs = { copyAtScreenSize: true, editor: null };

export async function getPrefs(): Promise<Prefs> {
  const v = (await browser.storage.local.get(KEY))[KEY] as Partial<Prefs> | undefined;
  return { ...DEFAULTS, ...v };
}

export async function setPrefs(patch: Partial<Prefs>) {
  await browser.storage.local.set({ [KEY]: { ...(await getPrefs()), ...patch } });
}

// What goes on the clipboard: at screen size when the capture is high-DPI and the setting is on.
export async function forClipboard(blob: Blob, scale: number): Promise<Blob> {
  if (scale <= 1.01 || !(await getPrefs()).copyAtScreenSize) return blob;
  const bmp = await createImageBitmap(blob);
  const w = Math.max(1, Math.round(bmp.width / scale));
  const h = Math.max(1, Math.round(bmp.height / scale));
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return c.convertToBlob({ type: 'image/png' });
}
