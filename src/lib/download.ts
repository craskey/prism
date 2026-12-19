// Saving a capture to disk, named after the capture, where you chose (prefs). Extension pages pass
// a Blob; the service worker (thumbnail Save) passes a data URL, since it can't make blob URLs.

import { cleanFolder, getPrefs } from './prefs';

export async function saveImage(src: Blob | string, name: string) {
  const { saveFolder, saveAsk } = await getPrefs();
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  const folder = cleanFolder(saveFolder);
  try {
    await browser.downloads.download({ url, filename: folder ? `${folder}/${name}` : name, saveAs: saveAsk, conflictAction: 'uniquify' });
  } finally {
    if (typeof src !== 'string') setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
