# Chrome Web Store listing

Paste into the developer console (chrome.google.com/webstore/devconsole). Publisher **Craskey**, contact **admin@craskey.com**;
website https://prism.craskey.com (Vercel project `prism`, DNS on Vercel).

**Listing (approved 2026-12-24, Unlisted):** https://chromewebstore.google.com/detail/prism-screenshot-record-a/jplmdenghpkfljnfophabohheakmepkm

## Package

`.output/prism-<version>-chrome.zip` (production build: `npm run zip`). Visibility: **Unlisted**.

## Store listing

**Name** (from the manifest): Prism: Screenshot, Record & Annotate

**Summary** (from the manifest, ≤ 132 characters):
Screenshots, recordings and step-by-step guides, with the text, console and network behind them. Local and private.

**Category:** Productivity (Tools) · **Language:** English

**Description:**

Prism captures anything on a page, and what's behind it: the words, the steps that led there, and, for developers, the console and network. Paste it anywhere, in one go.

SCREENSHOTS
• Area, element, visible area, full page and scrolling boxes, from a frozen frame (menus stay open)
• Edit: arrows, boxes, highlighter, spotlight, text, step numbers, pen, crop, share frames
• Edit the words in a screenshot: same size, weight and colours
• Secrets (API keys, tokens) hidden automatically; emails, phones and cards flagged
• Copy the text inside any screenshot

CONSOLE + NETWORK
• With DevTools open, each screenshot keeps the console and network exactly as they were at that moment
• Read it like DevTools; copy errors and failed requests for an issue; save as HAR
• Cookies and authorization headers are never stored; tokens and personal data are masked

FLOWS
• One key per step; Prism writes the captions from what you clicked and typed (passwords never recorded)
• Share a whole flow as one image, a GIF, numbered steps or a PDF

RECORDING
• Record a tab with its sound, your mic and a camera bubble; up to 5 minutes
• Trim, save as MP4 or GIF, turn any frame into a screenshot

LIBRARY
• Every capture, searchable by the text inside it, by site and by date
• Everything stays on your computer. No account, no cloud, no tracking.

**Support / homepage:** https://prism.craskey.com

## Privacy

**Single purpose:**
Capture and share what's on a browser tab: screenshots, step-by-step guides and tab recordings, optionally with the page's console and network details.

**Permission justifications:**

| Permission | Why Prism needs it |
|---|---|
| activeTab | Capture the tab you invoke Prism on (shortcut or toolbar). |
| scripting | Show the capture overlay, flow pill and camera bubble in the page you're capturing. |
| tabCapture | Full-page screenshots (fast method) and tab recordings. |
| offscreen | Record video and read text in screenshots (OCR) in the background. |
| storage | Settings and the state of a flow or recording in progress. |
| unlimitedStorage | The Library keeps your screenshots and videos on your computer. |
| clipboardWrite | Copy screenshots, text and reports to the clipboard. |
| contextMenus | "Open Library" on the toolbar icon's menu. |
| downloads | Save screenshots, videos, GIFs and HAR files where you choose. |
| favicon | Show site icons in the Library. |
| debugger | Only on a tab where you have DevTools open, after you take a screenshot: read that tab's console messages exactly as Chrome holds them, then detach. Never used otherwise. |
| Host access (optional, asked when needed) | Flows follow you across pages; the camera bubble follows page loads while recording. |
| devtools_page | With DevTools open, hands Prism the Network panel's list for the screenshot snapshot. |

**Remote code:** No. Everything ships in the package (including the OCR engine and language data).

**Data usage:** Prism does not collect or transmit any user data. Screenshots, recordings, console and network snapshots are stored locally in the browser (IndexedDB) and leave the computer only when the user copies, saves or drags them.
Certify: does not sell data, does not use data for unrelated purposes, not for creditworthiness.

**Privacy policy URL:** https://prism.craskey.com/privacy

## Images

- Icon 128×128: `public/icon/128.png`
- Screenshots 1280×800 (up to 5): `marketing/store/upload/screenshot-*.png`, in order
  (rendered by `MARKETING=$PWD/marketing/store npx playwright test e2e/marketing.spec.ts`, then scaled to 1280×800)
- Small promo tile 440×280: `marketing/store/tile-small.png`
- Marquee 1400×560 (optional): `marketing/store/marquee.png`
