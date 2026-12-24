// Why a capture can't happen, in words a person can act on. Used by the toolbar menu (before you
// try) and by the background (after a shortcut fails). Chrome reports the reason either through the
// tab's address or through the error `scripting.executeScript` throws, so both are read.

// Where the background leaves the reason for the menu (storage.session): { text, tabId, at }.
export const FAILURE_KEY = 'lastFailure';
export type Failure = { text: string; tabId?: number; at: number };

const STORE = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)/;
const BROWSER = /^(chrome|edge|about|devtools|chrome-extension|chrome-search|view-source):/;

/** A reason Prism can't work on this page at all, or null when it should be able to. */
export function blockedReason(url: string | undefined): string | null {
  if (!url) return null; // unknown: try, and explain the error if it fails
  if (STORE.test(url)) return "Chrome doesn't let extensions capture the Chrome Web Store. Try any other website.";
  if (BROWSER.test(url)) return "Chrome doesn't let extensions capture browser pages like settings or the New Tab page. Try a website.";
  if (url.startsWith('file:')) return null; // allowed once "Allow access to file URLs" is on; the error says if not
  if (!/^https?:/.test(url)) return "Prism can't capture this kind of page. Try a website.";
  return null;
}

/** What to tell the person when a capture failed with `error` on `url`. */
export function failureText(url: string | undefined, error: unknown): string {
  const e = String(error);
  const known = blockedReason(url);
  if (known) return known;
  if (/extensions gallery cannot be scripted/i.test(e)) return blockedReason('https://chromewebstore.google.com/')!;
  if (/cannot access a (chrome|edge|chrome-extension):\/\/ url|cannot be scripted/i.test(e)) return blockedReason('chrome://x')!;
  if ((url ?? '').startsWith('file:') || /file:\/\//.test(e))
    return 'To capture files on your computer, turn on "Allow access to file URLs" for Prism in chrome://extensions.';
  if (/cannot access contents of the page|must request permission/i.test(e))
    return "Prism couldn't reach this page. Click on the page once, then try again.";
  if (/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND|quota/i.test(e)) return 'Too many captures at once. Wait a second and try again.';
  return "Prism couldn't capture this page. Reload it and try again.";
}
