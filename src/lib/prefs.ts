// The few things Prism remembers about how you like to work. Local only.

export type EditorPrefs = { tool: string; color: string; sizeIndex: number; marker: string };

export type Prefs = {
  // Retina captures are 2× pixels; pasted as-is they show twice as big in Slack, Linear and docs.
  // Copies go out at screen size; the full-resolution original stays in the Library and in Save.
  copyAtScreenSize: boolean;
  editor: EditorPrefs | null;
  // Saving is optional (the Library is home). Chrome lets extensions write only inside Downloads,
  // so the location is a subfolder there, or "ask" to pick any folder each time.
  saveFolder: string; // '' = Downloads itself
  saveAsk: boolean;
  libraryGroup: 'date' | 'site' | 'none';
  libraryOrder: 'newest' | 'oldest';
  // Recording extras (SPEC §8.1): your face in a bubble, your voice over the tab's sound.
  recCamera: boolean;
  recMic: boolean;
  // Where the camera bubble sits: size, and its distance from the bottom-right corner (CSS px).
  bubble: { size: 's' | 'm' | 'l'; right: number; bottom: number };
};

const KEY = 'prefs';
const DEFAULTS: Prefs = { copyAtScreenSize: true, editor: null, saveFolder: '', saveAsk: false, libraryGroup: 'date', libraryOrder: 'newest', recCamera: false, recMic: false, bubble: { size: 'm', right: 24, bottom: 24 } };

// A subfolder name Chrome will accept: no traversal, no characters Windows or macOS reject.
export const cleanFolder = (s: string) =>
  s
    .split(/[\\/]+/)
    .map((p) => p.replace(/[:*?"<>|\x00-\x1f]/g, '').trim())
    .filter((p) => p && p !== '.' && p !== '..')
    .join('/');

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
