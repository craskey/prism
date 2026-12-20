# Chrome Web Store listing

Paste into the developer console (chrome.google.com/webstore/devconsole). Publisher **Craskey**, contact **admin@craskey.com**;
`{{SITE}}` is filled in once the website is live.

## Package

`release/prism-<version>-chrome.zip` (production build: `pnpm build && pnpm zip`). Visibility: **Unlisted**.

## Store listing

**Name:** Prism

**Summary** (from the manifest, ≤ 132 characters):
Screenshots, step-by-step flows and tab recordings, with console and network. For developers and QA. Local and private.

**Category:** Developer Tools · **Language:** English

**Description:**

Prism captures what happened on a page and hands it to someone, in one paste.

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

**Support / homepage:** {{SITE}}

## Privacy

**Single purpose:**
Capture and share what happened in a browser tab: screenshots, step-by-step flows and tab recordings, optionally with the page's console and network details.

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

**Privacy policy URL:** {{SITE}}/privacy

## Images

- Icon 128×128: `public/icon/128.png`
- Screenshots 1280×800 (up to 5): `marketing/store/screenshot-*.png`
- Small promo tile 440×280: `marketing/store/tile-small.png`
- Marquee 1400×560 (optional): `marketing/store/marquee.png`
