<p align="center"><img src="brand/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">Prism</h1>

<p align="center"><strong>Beyond pixels.</strong><br>
Screenshots, screen recordings and step-by-step flows, for Chrome and Edge.<br>
Free, no account, and everything stays on your computer.</p>

## What it does

- **Capture** an area, an element, the visible page, the full page or a scrolling box. The image is copied straight away, ready to paste.
- **Edit** with arrows, boxes, text, a highlighter, step numbers and crop. You can even change the text inside a screenshot. The original is always kept.
- **Hide secrets.** Passwords, API keys and card numbers are covered automatically. Emails and phone numbers are offered.
- **Record a tab** for up to 5 minutes, with your camera and mic if you like. Trim it, then save it as a video or a GIF.
- **Record a flow.** Each capture becomes a step, along with what you clicked and typed in between. Export it as Markdown, PDF, GIF or one tall image.
- **Find it again.** The Library searches the text inside your screenshots.
- **Debug.** With DevTools open, a screenshot also keeps the page's console and network activity.

## Install

Prism isn't listed in a public store yet, so build it and load it yourself. You need [Node.js](https://nodejs.org) and [pnpm](https://pnpm.io/installation).

```sh
git clone https://github.com/craskey/prism.git
cd prism
pnpm install
pnpm build
```

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose the `.output/chrome-mv3` folder.

If `pnpm install` ends with `ERR_PNPM_IGNORED_BUILDS` for `tesseract.js`, you can carry on. pnpm blocked a script that only shows a donation message.

## Shortcuts

| Keys | What it does |
|---|---|
| `Alt+Shift+S` | Open the capture overlay |
| `Alt+Shift+R` | Capture the last area again |
| `Alt+Shift+F` | Start or stop a flow |
| `Alt+Shift+V` | Start or stop recording this tab |

On a Mac, `Alt` is the `⌥ Option` key. Change any of these at `chrome://extensions/shortcuts`.

With the overlay open:

| Keys | What it does |
|---|---|
| Drag | Capture an area |
| `Space` | Pick an element |
| `Enter` | Capture the visible page |
| `F` | Capture the full page |
| `T` | Capture after 3, 5 or 10 seconds |
| `C` | Copy the colour under the cursor |
| `Esc` | Cancel |

## Privacy

Captures are stored in your browser, and nothing is uploaded. Reading text from images (OCR) also happens on your computer. Something leaves only when you paste, drag or save it.

Prism asks for access to all websites only when a feature needs it, such as a flow that follows you from page to page.

## Develop

```sh
pnpm dev          # opens Chrome with Prism loaded, and reloads as you edit
pnpm check        # type check
pnpm test         # unit tests
pnpm test:e2e     # browser tests, on the real extension
pnpm pages        # pages for trying things by hand: http://localhost:5174
```

The first time you run `pnpm dev`, turn on **Developer mode** at `chrome://extensions` in the browser it opens. Otherwise Chrome disables Prism when it reloads. That browser keeps its profile in `.wxt/`, so you only do this once.

Before the first `pnpm test:e2e`, install its browser with `pnpm exec playwright install chromium`.

Full-page capture has a fast method that needs a real shortcut press, so test that one by hand: run `pnpm pages`, open a page, press `Alt+Shift+S`, then `F`.

| Where | What's there |
|---|---|
| `src/entrypoints/background.ts` | The centre of it all: takes captures and handles messages |
| `src/entrypoints/overlay.ts` | What you see on the page while capturing |
| `src/entrypoints/popup`, `library`, `editor`, `video`, `flow-view` | Prism's own screens, in Svelte |
| `src/lib` | Shared logic: storage, redaction, exports |
| `e2e` | Browser tests and their test pages |

Built with [WXT](https://wxt.dev), [Svelte 5](https://svelte.dev) and TypeScript. Planned features and design decisions are in [SPEC.md](SPEC.md). The spec is frozen: a change needs an entry in its change log.
