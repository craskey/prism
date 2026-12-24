# Prism — Frozen Product Spec v1.0

> Status: **FROZEN** · 2026-12-19
> Change rule: nothing in this file changes without a written entry in §20 Change Log stating *what*, *why*, and *what it displaces*. We build to this document; we do not redesign while building.

---

## 0. Frozen decisions

| # | Decision | Value |
|---|---|---|
| 1 | Name | **Prism** |
| 2 | First users | Technical teams: **Developers, UI/Design, QA** |
| 3 | Later users | Phase 2: Product, Marketing/Sales, CX · Phase 3: everyone else |
| 4 | Browsers | **Chrome + Edge** (Manifest V3, one codebase) |
| 5 | Cloud | **None.** Local-only. Sharing = clipboard copy-paste + drag-out + file export |
| 6 | AI | **On-device by default.** Optional cloud AI via user's own Claude API key (BYOK), stored locally |
| 7 | Pricing | **Free.** No accounts, no tiers, no locks. Internal team test first |
| 8 | UI framework | **Svelte 5** + TypeScript |
| 9 | Distribution (test phase) | Unlisted Chrome Web Store + Edge Add-ons listing, or load-unpacked zip for the team |

---

## 1. Thesis

Every other tool captures **pixels**. Prism captures **pixels + DOM + events** (a *semantic capture*). One capture can then become any output: screenshot, flow, bug report, video, GIF, Playwright test.

**Tagline:** *Beyond pixels.*

---

## 2. Users and jobs (Phase 1)

| User | Core job | Prism's answer |
|---|---|---|
| Developer | Reproduce and fix bugs fast | Replay buffer, console/network/HAR, environment stamp, element selectors |
| UI / Design | Verify the build matches the design | Inspect capture (computed CSS), design overlay, ruler, color picker, responsive set |
| QA | Prove pass/fail, report it, recheck every release | Flows with branches, step captions, paste-ready bug reports, regression diffs, Flow → Playwright |

Shared constraints: they work on `localhost` and staging, staging often contains real personal data, everything ends up in Linear or Microsoft Teams **by paste**.

---

## 3. Principles (non-negotiable)

1. **Acts on what has happened. Never interrupts what is happening.**
2. **Zero decisions before capture.** Everything (crop, redact, output) is decided after.
3. **One keystroke to capture, one more to share.**
4. **Local by default.** Nothing leaves the machine unless the user pastes, drags, or exports it.
5. **Never annoying.** Speed means nothing if the app is irritating.

### 3.1 Anti-annoyance rules
1. Buttons never move. Adaptive behavior uses one fixed **smart slot** whose label changes but position doesn't.
2. No onboarding tours, no "What's new" pop-ups, no rating prompts, no upgrade prompts (it's free).
3. No badges, no red dots, no sounds by default (shutter sound opt-in).
4. Never steals focus from the page.
5. All animation ≤ 150 ms, transform/opacity only, respects `prefers-reduced-motion`.
6. Every automatic action has a **"Why?"** on hover and a **"Don't do this"** in place.
7. Interruption only to prevent unrecoverable loss (see §4.3).
8. Self-measuring: suggestion types under 20% acceptance auto-disable; L2 actions undone more than 10% of the time demote to L1. (Measured locally; no telemetry leaves the machine.)

---

## 4. Autonomy model

### 4.1 Levels
| Level | Name | Behavior |
|---|---|---|
| L0 | Off | Nothing |
| L1 | Ghost | Faint suggestion. `Tab` accepts, ignoring = no |
| L2 | Do + undo | Done automatically, visible marker, one-click undo |
| L3 | Silent | Invisible background work (OCR, titles, tags) |

### 4.2 Learning ladder
- New behaviors start at **L1**.
- 3 consecutive accepts in the same context (domain + behavior) promote to **L2**.
- 2 dismissals in a context demote and stay off there until re-enabled.
- An undo of an L2 action demotes it to **L1**.
- **Habits** page (Settings) lists every learned habit in plain words; each editable/deletable. Stored locally only.

### 4.3 Hard limits
**Never autonomous:** sharing, uploading, permanent deletion, overwriting the clipboard after the user has used it, starting a recording, contacting anyone.

**Allowed interruptions (loss prevention only):**
- Mic silent 5 s into a recording with mic enabled
- The recorded tab was closed
- Storage nearly full (< 500 MB free in quota)
- Copying/exporting a capture with an unredacted detected secret (API key / password / token) → single inline gate: **"Contains a secret. Blur it? [Blur] [Copy anyway]"**

**Suggestion budget:** max 1 per capture, max 3 unsolicited per day, zero while typing, dragging, or recording.

### 4.4 Context signals
| Signal | Inferred context |
|---|---|
| `localhost`, `127.0.0.1`, `*.local`, `staging.*`, `dev.*`, `*.vercel.app`, `*.netlify.app` | Dev context → bug mode |
| Console errors present on page | Something broke |
| Docs/help-center domains, Notion, Confluence | Documentation |
| Figma tab open | Design QA |
| 3+ captures on one domain within 5 min with interactions between | A flow |
| Repeated crop on same domain | Habit |
| Past output choices per domain | Default output |

Never used: time of day, tab count, browsing history outside captures.

---

## 5. Surfaces

Prism has exactly **six** surfaces.

### 5.1 Capture overlay (in-page)
- Triggered by `Alt+Shift+S`. Injected on demand via `activeTab` + `scripting`. Shadow DOM, vanilla TS, < 20 KB gz.
- Page dims to 40% ink. Slim command bar at top-center:

```
┌────────────────────────────────────────────────────────────────────┐
│  ▭ Area   ◰ Element   ⤓ Full page   ▢ Visible   ⏱ Delay          │
│                                            ● Record    ⫶ Flow       │
└────────────────────────────────────────────────────────────────────┘
```

| Key | Action |
|---|---|
| drag | Area capture (default); captures on release |
| click | Captures the element under the pointer |
| `Space` | Toggle element mode |
| `↑` / `↓` | Element mode: parent / child |
| `F` | Full page |
| `Enter` | Visible area (element mode: the highlighted element) |
| `T` | Delay 3s (press again: 5s, 10s) |
| arrows / `Shift`+arrows | Nudge selection 1px / 10px |
| `Alt` (hold) | Disable element snapping |
| `R` | Start recording |
| `Esc` | Cancel |

- Loupe: 8× magnifier, pixel coords, selection W×H, color under cursor. `C` copies hex.
- Area selection snaps to element edges (L3); edge glows 80 ms on snap.

### 5.2 Quick-access thumbnail
- Appears bottom-right < 300 ms after capture. Image is **already on the clipboard**.
- Layout:

```
┌──────────────────────────┐
│   [ thumbnail preview ]  │
│                          │
│ Copy · Edit · ◆Smart · ⋯ │
└──────────────────────────┘
```
- **Smart slot** (fixed position): `Copy report` on dev context with errors · `Add to flow` when flow active · `Copy` otherwise.
- `⋯`: Save as… · Copy as Markdown · Copy with environment · Delete.
- Draggable directly into Teams, Slack, Jira, GitHub, Figma (native drag-out; files via Chrome `DownloadURL` drag).
- Auto-dismiss 6 s; hover pauses; stacks up to 3 vertically.
- Microcopy: **"Copied. Paste anywhere."**

### 5.3 Editor (app tab)
```
┌─ Prism ─────────────── [Image | Flow | Report | Video | GIF] ──── Copy ▾ ┐
│ ┌──┐                                                      ┌───────────────┐│
│ │↗ │                                                      │ Inspect       ││
│ │▭ │                                                      │ Redact (3)    ││
│ │T │               [ canvas ]                             │ Environment   ││
│ │▒ │                                                      │ Export        ││
│ │① │                                                      │               ││
│ │⌗ │                                                      │               ││
│ │◎ │                                                      │               ││
│ │✎ │                                                      │               ││
│ └──┘                                                      └───────────────┘│
└────────────────────────────────────────────────────────────────────────────┘
```
| Tool | Key | Notes |
|---|---|---|
| Arrow | `A` | Snaps head to element center; carries element selector |
| Box | `B` | Snaps to element bounds |
| Text | `T` | |
| Blur / pixelate | `X` | |
| Step number | `N` | ①②③ auto-renumber |
| Crop | `C` | Aspect presets |
| Spotlight | `S` | Dim everything except selection |
| Pen | `P` | |
| Ruler | `M` | Distance between elements (from DOM boxes) |
| Color pick | `I` | Hex/RGB/HSL |
| Inspect | `⌥ click` | Computed CSS of clicked element: font, size, weight, color, padding, margin, selector |
| Edit page text | `E` | Edit captured DOM text, re-render |

- Non-destructive: original is never modified; edits stored as layers.
- Undo/redo `⌘Z / ⇧⌘Z`, unlimited per session.

### 5.4 Flow pill (in-page, while a flow is active)
```
●  Flow · 3 steps   ✅ 1   ❌ 2   ⏸   ■
```
- Top-center, 32 px tall, draggable. `1` = mark last step Expected, `2` = Failed. `■` ends the flow and opens it in the Editor.

### 5.5 Recorder pill (in-page, while recording)
```
● 00:42   ‖   ✎   ◉ cam   ▬▬▬ mic   ■
```
- Recording red dot pulses at 1 Hz. Pen strokes fade after 3 s.

### 5.6 Library (app tab, `Alt+Shift+L` — user-assigned, see §15)
```
┌────────────┬─────────────────────────────────────────────────────────────┐
│ All        │  🔍 Search text, sites, or describe it…                     │
│ Screenshots│ ─────────────────────────────────────────────────────────── │
│ Flows      │  [card] [card] [card] [card] [card]                         │
│ Recordings │  [card] [card] [card] [card] [card]                         │
│ Reports    │                                                             │
│ ── Sites ──│                                                             │
│ localhost  │                                                             │
│ app.acme…  │                                                             │
│ ── Tags ── │                                                             │
│ Trash      │                                                             │
└────────────┴─────────────────────────────────────────────────────────────┘
```
| Key | Action |
|---|---|
| `/` | Focus search |
| `J` / `K` | Next / previous |
| `Space` | Quick preview |
| `E` | Open editor |
| `⌘C` | Copy |
| `#` | Tag |
| `⌫` | Move to Trash |
| `⌘K` | Command bar |

- Cards: thumbnail, AI title, favicon + domain, relative age. Video cards scrub on hover.
- Duplicates collapse into stacks (L3). Trash retains 30 days.

### 5.7 Command bar (`⌘K` in Library/Editor)
Natural-language and fuzzy commands. Always shows the plan in one line before executing: *"Full page × 4 tabs → blur emails → 1 PDF. ↵ Run"*.

---

## 6. Capture modes (exact behavior)

| Mode | Behavior | Acceptance |
|---|---|---|
| Area | Drag rectangle; snap to elements; nudge keys | Output pixel-exact at device pixel ratio |
| Visible | Current viewport | < 300 ms to clipboard |
| Full page | Scroll + capture + stitch; sticky/fixed elements captured once; lazy images forced to load; animations paused; infinite pages get a stop slider | No duplicated headers; no seams on a 20-screen page |
| Element | Hover highlight; `↑/↓` traverse; optional padding (0/8/16/32 px) | Bounds match `getBoundingClientRect` within 1 px |
| Scrollable element | Pick any scrollable container; full inner content stitched | Chat panels, tables, code blocks capture fully |
| Delay | 3/5/10 s countdown, overlay hidden during countdown | Hover menus/tooltips capturable |
| Freeze | Pauses CSS animations, transitions, media; blocks `mouseleave` effects | Dropdowns stay open |
| Repeat last area | Same rectangle on current tab | Identical crop |
| Responsive set | Captures at 375 / 768 / 1440 px widths via window resize sequence; composed side-by-side | Three captures + one composite |
| Window / screen | `getDisplayMedia` picker; semantic features off | Works on any app |
| Context menu | Capture this element / this image / selection as text card | |

**Platform limit:** `chrome://`, `edge://`, and Web Store pages block content scripts. Prism falls back to window capture with the note: *"Chrome protects this page. Captured as a window instead."*

---

## 7. Flows

### 7.1 Start
1. `Alt+Shift+F` → flow pill appears, every capture appends.
2. Thumbnail `◆ Start flow from here`.
3. Library: multi-select → **Bind as flow**.
4. Auto-suggest (L1) at next pause: *"4 captures on app.acme.com in 2 min. Bind as flow? ↵"*

### 7.2 Step model
Each step stores: image, URL, title, timestamp, environment, console errors since previous step, and the **action log** between the previous step and this one.

Action log → caption (L3): *"Typed into **Email** · Typed into **Password** (masked) · Clicked **Log in** · Navigated to /dashboard"*.

### 7.3 Auto-capture (opt-in per flow)
Capture on every click that causes a DOM change > threshold and on every navigation. Debounced 400 ms after DOM settles.

### 7.4 Outcomes and branches
- Mark step ✅ Expected / ❌ Failed (`1` / `2`).
- Outcome detection (L1): error toast/alert role elements, HTTP 4xx/5xx on the triggering request, console error → step pre-marked ❌ (unconfirmed, dashed).
- Re-running a flow from the same start URL offers **Add as branch**. Branches render:

```
[Login] → [Credentials] → [Click Log in] ─┬─► ✅ Dashboard
                                           └─► ❌ "Invalid password"
```
- Compare branch steps side-by-side with pixel diff.

### 7.5 Outputs
Filmstrip board · Markdown guide · PDF · single stitched tall image · GIF · Bug report (§9) · **Playwright test** (§10).

---

## 8. Recording and replay buffer

### 8.1 Recording
- Sources: **This tab** (default, semantic capture on) · Window · Screen.
- Audio: mic, tab audio; live level meters. Camera bubble (circle, drag/resize, 3 sizes).
- Pause/resume, pen + spotlight during recording, click ripples, keystroke display (modifier combos only, never plain text).
- Countdown 3 s (skippable with `Enter`).
- On stop → Editor opens with (L2): auto-zoom segments from real click targets, silence cuts marked gray, captions, title, chapters.
- Microcopy: **"Ready. Zooms and captions added. Undo any of it."**
- Outputs: MP4 (H.264), WebM (VP9), GIF (any range), still frame → screenshot.

### 8.2 Replay buffer (opt-in, off by default)
- Keeps last **60 s** of the active tab in memory: pixels (low-bitrate ring buffer), DOM events, console, network.
- `Alt+Shift+B` saves it: video + steps + console + HAR.
- Memory cap 150 MB; never written to disk until saved; paused on sites in the block list; indicator: small dot in toolbar icon only.

---

## 9. Bug report output

Generated from a capture, flow, recording, or replay buffer.

```
## <AI title or user title>
**Environment:** Chrome 143 · macOS 15 · 1440×900 @2x · https://staging.acme.com/login · 2026-12-19 14:22
**Build:** <from meta[name=version|build|commit] if present>

### Steps
1. Opened /login
2. Typed into Email
3. Typed into Password (masked)
4. Clicked "Log in"

### Expected
<from ✅ branch, or empty>

### Actual
<from ❌ step / error text>

### Console
<errors, deduped, max 20 lines>

### Network
<failed requests: method, URL, status>
```

### 9.1 Paste kit (no cloud)
Clipboard constraints: one image per clipboard write; video/HAR cannot be placed on the clipboard. So:

| Action | Clipboard content | Use |
|---|---|---|
| **Copy report** | `text/html` (formatted report) + `text/plain` (Markdown) | Paste into Linear/GitHub/Teams |
| **Copy image** | `image/png` (annotated composite) | Paste after the report |
| **Paste queue** | After each paste, `Alt+Shift+V` loads the next step image onto the clipboard; pill shows `Step 2/5 ready` | Multi-image tickets |
| **Drag files** | Thumbnail strip in the report panel: drag video, HAR, images straight into the ticket | Attachments |
| **Export bundle** | `.zip` with report.md, images, video, HAR | Archive / email |
| **Export viewer** | One self-contained `.html` file: flow board, screenshots, inspect panel, console/network, video. Opens in any browser, no server | Drop into Teams or a ticket; receiver gets the interactive version |

Exact paste rendering is verified against Microsoft Teams, Slack, GitHub Issues, and Linear (see §17 acceptance).

---

## 10. Flow → Playwright test
- Converts a flow's action log into a Playwright `test()` with resilient locators: `getByRole` → `getByLabel` → `getByText` → `data-testid` → CSS fallback.
- Passwords become `process.env.<NAME>` placeholders; typed values configurable as literals or fixtures.
- ✅ steps become `expect(page).toHaveURL` / `toBeVisible` assertions; screenshots become `toHaveScreenshot` optional.
- Deterministic generator first (no AI). Optional cloud AI refines naming and assertions.
- Output: copy to clipboard or download `.spec.ts`.

---

## 11. Library and search
- Storage: OPFS (files) + IndexedDB (metadata, index).
- **L3 on every capture:** OCR text, AI title, tags, domain grouping, duplicate detection (perceptual hash).
- Search: full-text (title, OCR, URL, tags, step captions) via MiniSearch; semantic search via on-device text embeddings; image-meaning search (CLIP) in v1.x.
- Filters: type, site, date, tag, outcome (✅/❌).
- Cleanup suggestion (L1, Library only, max monthly): *"140 captures unopened in 90 days. Archive?"*

---

## 12. Privacy and redaction
- Password inputs: **always** masked in pixels, DOM, and logs. Not configurable.
- Auto-redact detectors (L1 → L2 per domain): emails, phone numbers, card numbers (Luhn), API keys/tokens (provider prefixes + entropy), JWTs, IBANs; names/addresses via on-device model.
- Redaction is applied using DOM boxes, so it is precise and survives scroll in recordings.
- Header/cookie values stripped from HAR by default (`Authorization`, `Cookie`, `Set-Cookie`).
- Block list: domains where Prism never injects or buffers.
- Incognito: off by default; if enabled, captures auto-expire at session end.
- No telemetry. No network calls except: (a) user-enabled cloud AI with their own key, (b) on-device model downloads (one-time, from a pinned CDN URL, shown in Settings).

---

## 13. AI

| Feature | On-device | Cloud (BYOK, optional) |
|---|---|---|
| OCR | Tesseract.js (v1) → PaddleOCR on ONNX Runtime Web/WebGPU | — |
| Titles, tags | Chrome/Edge built-in Prompt API where available; heuristic fallback (domain + page title + OCR keywords) | Claude Haiku 5.5 (`claude-haiku-5-5`) |
| Semantic search | transformers.js small embedding model | — |
| Captions | Whisper (base) via transformers.js/WebGPU | — |
| PII detection | Regex + entropy + small NER model | — |
| Bug summary | Template from structured data | Claude Sonnet 5.5 (`claude-sonnet-5-5`) |
| Playwright refine | Deterministic generator | Claude Sonnet 5.5 |

- Every AI feature has a non-AI fallback. The product works fully with AI off.
- BYOK key stored in `chrome.storage.local`, never synced, never logged. Settings shows exactly what is sent before first use.

---

## 14. Design system

### 14.1 Color tokens
| Token | Dark (default) | Light |
|---|---|---|
| `--ink` (bg) | `#0E0E12` | `#FAFAFB` |
| `--surface` | `#17171D` | `#FFFFFF` |
| `--surface-2` | `#1F1F27` | `#F2F2F5` |
| `--line` | `#26262E` | `#E4E4EA` |
| `--text` | `#ECECF1` | `#14141A` |
| `--muted` | `#8B8B97` | `#6B6B78` |
| `--signal` (accent: capture + primary actions only) | `#6B8AFF` | `#3F55E0` |
| `--on-signal` (text on accent) | `#0E0E12` | `#FFFFFF` |
| `--spectrum` (brand moments only: icon, logo, store art) | `#5EE0FF → #5B7CFF → #7A4DFF` | same |
| `--rec` (recording only) | `#FF3B30` | `#E5281D` |
| `--fail` | `#FF6B6B` | `#D93636` |
| `--pass` | `#3DF5B0` | `#00A870` |
| `--focus` ring | `#6B8AFF` 2px, 2px offset | `#3F55E0` |

Rule: only `--signal` and `--rec` carry color (plus `--pass`/`--fail` for outcomes). Everything else is neutral. `--spectrum` never appears in working UI.

### 14.2 Type
- UI: **Inter** (variable), 13 px base, 1.45 line height. Sizes: 11 / 13 / 15 / 20 / 28.
- Mono: **JetBrains Mono** for timestamps, dimensions, hex, code, selectors.
- Weights: 400, 500, 600. No bold 700 in UI.

### 14.3 Space, radius, elevation
- Spacing scale (px): 2, 4, 8, 12, 16, 24, 32, 48.
- Radius: 6 (controls), 10 (cards, pills), 14 (panels).
- Elevation: one shadow `0 8px 24px rgba(0,0,0,.35)` (dark) / `0 8px 24px rgba(20,20,26,.12)` (light). Overlays only.

### 14.4 Motion
- Durations: 80 ms (micro), 120 ms (default), 150 ms (max).
- Easing: `cubic-bezier(.2,.8,.2,1)` out; springs only for drag.
- Shutter: one 10% white flash, 80 ms.
- Thumbnail: slide-in 12 px + fade, 120 ms.
- Library → Editor: View Transition on the card image.
- `prefers-reduced-motion`: all motion → instant opacity fade.

### 14.5 Icons
Lucide, 1.5 px stroke, 16 px (UI) / 20 px (tool rail).

### 14.6 Voice and microcopy
- Short, plain, present tense. No exclamation marks. No "Oops".
- Examples: "Copied. Paste anywhere." · "Ready. Zooms and captions added. Undo any of it." · "Chrome protects this page. Captured as a window instead." · "Contains a secret. Blur it?"

---

## 15. Architecture

```
┌──────────────────────── Chrome / Edge ───────────────────────┐
│ Service worker: commands · routing · permissions · jobs      │
│   ├─► Overlay (on-demand, Shadow DOM, vanilla TS)            │
│   ├─► Event logger (on-demand content script, all_frames)    │
│   ├─► Offscreen document: tabCapture · WebCodecs · buffer    │
│   └─► App tab (Svelte 5): Library · Editor · Settings        │
│         └─► Workers (Comlink): OCR · encode · export · search│
│ Storage: OPFS (blobs) + IndexedDB via idb (metadata/index)   │
└──────────────────────────────────────────────────────────────┘
```

| Concern | Choice |
|---|---|
| Build | WXT (Vite), pnpm |
| Language | TypeScript strict |
| UI | Svelte 5 (runes) |
| Styling | Plain CSS + tokens (§14) |
| Overlay | Vanilla TS + Canvas 2D in Shadow DOM |
| Editor | Canvas bitmap + SVG annotation layer; export via OffscreenCanvas in worker |
| Video | `chrome.tabCapture` → offscreen doc; WebCodecs encode; Mediabunny mux; ffmpeg.wasm fallback only |
| Video preview/export compositor | WebGL2 |
| Full page | Scroll + capture + stitch (see §19 risk R1) |
| Event log | Custom lightweight logger (rrweb deferred to Phase 2 demos) |
| Search | MiniSearch + transformers.js embeddings |
| Workers | Comlink |
| Lint/format | Biome |
| Tests | Vitest (unit), Playwright with extension loaded (e2e) |

### 15.1 Permissions
`activeTab`, `scripting`, `tabCapture`, `offscreen`, `storage`, `unlimitedStorage`, `clipboardWrite`, `contextMenus`, `downloads`. Optional (requested when the feature is first enabled): `<all_urls>` host permission (auto-capture flows, replay buffer), `webNavigation`.

### 15.2 Shortcuts
Chrome allows max **4** suggested shortcuts in the manifest; others are user-assignable in `chrome://extensions/shortcuts`.

| Command | Default |
|---|---|
| Open capture overlay | `Alt+Shift+S` |
| Start/stop flow | `Alt+Shift+F` |
| Save replay buffer | `Alt+Shift+B` |
| Repeat last area | `Alt+Shift+R` |
| Open Library | (user-assigned; also via toolbar icon) |
| Paste queue next | (user-assigned; also via flow pill button) |

In-overlay/editor keys (§5) are handled by Prism directly and don't count toward the limit.

### 15.3 Data model
```ts
type Capture = {
  id: string; kind: 'image' | 'video'; createdAt: number;
  url: string; domain: string; pageTitle: string;
  env: { browser: string; os: string; viewport: [number, number]; dpr: number; build?: string };
  files: { original: string; render?: string; thumb: string };   // OPFS paths
  layers: Annotation[]; redactions: Redaction[];
  dom?: string;                                                  // OPFS path to snapshot
  ocrText?: string; title?: string; tags: string[]; phash?: string;
  flowId?: string; stepIndex?: number; outcome?: 'pass' | 'fail' | 'unconfirmed';
  actions?: ActionEvent[]; console?: ConsoleEntry[]; network?: NetworkEntry[];
  deletedAt?: number;
};
type Flow = { id: string; name: string; startUrl: string; branches: { id: string; stepIds: string[] }[]; createdAt: number };
type Habit = { context: string; behavior: string; level: 0 | 1 | 2 | 3; accepts: number; dismisses: number };
```

---

## 16. Performance budgets (release-blocking)

| Metric | Budget |
|---|---|
| Shortcut → overlay visible (frozen frame) | < 150 ms |
| Capture → thumbnail + clipboard | < 300 ms |
| Open editor | < 400 ms |
| Overlay bundle | < 20 KB gz |
| Cost on pages not using Prism | 0 (no content script) |
| Idle RAM | ≈ 0 (SW asleep) |
| Library scroll, 10k items | 60 fps |
| Full page, 10-screen page | < 3 s (target; see R1) |
| Replay buffer | < 150 MB RAM |

---

## 17. Releases

Each release ships only when its acceptance list passes.

**Current focus: v0.1.** Prism must be the best screenshot tool available before any later release starts. Flows, recording, and automation wait until v0.1 is excellent and in daily use by the team.

### v0.1 — Capture core
Area, Visible, Full page, Element, Scrollable element, Delay, Freeze, Repeat last area · Thumbnail with smart slot · Editor: arrow, box, text, blur, step numbers, crop, pen · Environment stamp · Password masking + auto-redact (L1) · Local Library with OCR search, AI/heuristic titles, Trash.

Acceptance: budgets §16 met · paste of image into Teams, Slack, GitHub, and Linear works · full-page capture correct on 5 reference sites (one with sticky header, one infinite scroll, one lazy-load, one SPA, one localhost app).

### v0.2 — Flows
Manual + auto flows, flow pill, step captions from action log, ✅/❌ marking, branches, outcome detection (L1), auto-grouping suggestion (L1), outputs: filmstrip, Markdown, PDF, stitched image.

Acceptance: a 5-step login flow (success + failure branch) produces a correct Markdown guide in under 2 s.

### v0.3 — Dev bug kit
Tab recording with event log · Replay buffer · Console + network + HAR capture · Bug report output · Paste kit (copy report, paste queue, drag files, zip bundle, `.html` viewer export).

Acceptance: pasted report renders correctly in Teams, Slack, GitHub Issues, and Linear · `.html` viewer opens offline in Chrome/Edge with flow board, inspect, and video working · replay buffer saves the last 60 s within 1 s.

### v0.4 — UI and QA power
Inspect capture (computed CSS) · Ruler · Color picker · Design overlay (image overlay with opacity + difference blend) · Responsive set · Edit page text.

### v1.0 — Automation
Flow → Playwright · Regression diff (re-run flow, per-step pixel diff) · Live captures (re-capture by URL + selector on demand) · Batch URL capture · Command bar · Habits page · Auto-zoom, silence cut, captions for recordings · Optional BYOK cloud AI.

### Phase 2 (Product, Marketing/Sales, CX)
Video messages with camera polish, guides with embeds, beautify backgrounds/device frames, interactive demos (rrweb), help-center embeds, optional cloud sharing (re-decide), Firefox (re-decide).

### Phase 3 (everyone)
Research clipping, evidence capture, page watching, social presets.

---

## 18. Out of scope (until a Change Log entry says otherwise)
Accounts · cloud storage/share links · paid tiers · direct Jira/Linear/GitHub API integrations · Firefox/Safari · mobile · desktop app · telemetry.

---

## 19. Known platform risks (spike in week 1 of v0.1)

| ID | Risk | Mitigation to test |
|---|---|---|
| R1 | `captureVisibleTab` is rate-limited (~2 calls/s) → slow full page | **Resolved 2026-12-19.** Method B (frames from a short-lived `tabCapture` stream, read with `MediaStreamTrackProcessor`) is the default: 2.6 s for 11 screens, correct output, verified by hand. Method A (scroll + `captureVisibleTab`) is the fallback when tab capture is unavailable: 5.2 s for 10 screens. Chrome's capture indicator shows during B and cannot be hidden; a "Quiet full page" setting (method A) is planned. `chrome.debugger` route rejected (shows banner). |
| R2 | Clipboard image write requires focused document | **Resolved 2026-12-19.** Write inside the user gesture with a promised `ClipboardItem` blob, so slow captures keep activation. Passes for keyboard, click, and shortcut-only paths (e2e). |
| R3 | `Alt+Shift` switches keyboard layout on some Windows setups | Remappable; detect Windows and suggest alternative in Settings |
| R4 | Cross-origin iframes: element bounds need per-frame scripts | **Resolved 2026-12-19.** Pickers in every reachable frame report rects upward with frame offsets; exact element captured inside a cross-origin iframe (e2e). Without host permission for the frame's origin, the iframe box is captured. |
| R5 | Built-in Prompt API availability varies by device/browser | Heuristic fallback always present |
| R6 | WebGPU unavailable on some machines | WASM fallback for OCR/Whisper; captions marked "slower on this device" |
| R7 | OPFS quota eviction | Request `unlimitedStorage`; show storage meter in Settings |
| R8 | Paste rendering differs across Teams/Slack/Linear | Per-target HTML templates; acceptance tests in §17 |

---

## 20. Change Log

| Date | Change | Why | Displaces |
|---|---|---|---|
| 2026-12-19 | v1.0 frozen | — | — |
| 2026-12-19 | Added `.html` viewer export to v0.3 paste kit | No cloud means receivers only get static outputs; a self-contained file restores the interactive view | Nothing |
| 2026-12-19 | Removed Jira from acceptance targets | Team does not use Jira | Jira paste tests |
| 2026-12-19 | Declared v0.1 (screenshot core) as sole current focus | Best screenshot tool first; prove it in daily team use | Later releases wait |
| 2026-12-19 | Ticket tool set to Linear | Team uses Linear | — |
| 2026-12-19 | Tagline changed to "Beyond pixels." | Owner preference; short, names the core difference | "Capture once. Output anything." |
| 2026-12-19 | Full page uses method B (tab capture) by default, method A as fallback; R1, R2, R4 resolved | Week-1 measurements (see §19) | Full-page design open question |
| 2026-12-19 | Capture scale is read from the captured bitmap, never from `devicePixelRatio` | `captureVisibleTab` can return images at a different scale than the page reports | — |
| 2026-12-19 | Brand color: Spectrum (cyan → blue → violet); accent `--signal` becomes blue `#6B8AFF` / `#3F55E0`; icon redrawn without glow | Owner found mint odd; spectrum matches the prism and "Beyond pixels" | Signal mint `#3DF5B0` |
| 2026-12-19 | Overlay sits on a frozen frame: the tab is snapshotted on the shortcut and selection happens on that still image | Hover menus and tooltips stay open, loupe works, area/element/visible captures are instant crops with no flash (owner chose) | Live-page overlay; Freeze mode (`Z`) removed as unnecessary |
| 2026-12-19 | Overlay budget 50 → 150 ms | Frozen frame adds one `captureVisibleTab` (~50 ms measured, median) | §16 50 ms |
| 2026-12-19 | Area capture fires on mouse release; a click (no drag) captures the element under the pointer | One gesture to capture, like CleanShot; nudge keys deferred to the editor's crop | Nudge-before-capture |
| 2026-12-19 | v0.1 stores capture files in IndexedDB, not OPFS | IndexedDB holds blobs by reference, works in the service worker and every page, and one store keeps metadata and files consistent; revisit if large libraries show limits | OPFS for blobs (§11, §15) |
| 2026-12-19 | OCR is Tesseract (SIMD LSTM + English `best_int`) bundled in the extension and run in the offscreen document | Offline and private (§12); adds ~6.9 MB to the package | On-demand model download |
| 2026-12-19 | Library search is exact/prefix for short words, fuzzy only for words over 5 letters | "hover" must not match "over"; OCR typos happen in longer words | Fuzzy everywhere |
| 2026-12-19 | Library opens from the toolbar icon's right-click menu, the thumbnail ⋯ menu and the editor; its shortcut is user-assigned | Chrome allows 4 suggested shortcuts (§15.2) | — |
| 2026-12-19 | Live Text added to v0.1: OCR stores word boxes; drag over words in the editor or Library preview to select and copy them; "Copy text" in the thumbnail ⋯ menu, Library cards (⇧⌘C) and editor | Owner asked to copy text from screenshots; the OCR data already existed | Search-only use of OCR |
| 2026-12-19 | Secrets (API keys, tokens, JWTs, card numbers, shown passwords) are blurred automatically from the first capture (L2: do + undo, removable blur layers, original kept); emails and phones are L1 suggestions (ghost outlines + "Blur all"); the copy/save gate appears only if a secret is made visible again | A leaked key can't be taken back, so the safe default is on; personal details are often intended | Starting secrets at L1 (§4.2, §12); per-domain learning comes with the Habits page (v1.0) |
| 2026-12-19 | Shown password fields are masked (`-webkit-text-security`) before every snapshot, full page and scroll capture, then restored | §12 "always masked in pixels" | — |
| 2026-12-19 | Live Text and "Copy text" skip words under any blur | Otherwise copying text would leak what a blur hides | — |
| 2026-12-19 | Blur tool becomes **Redact** (`X`) with a style option: `****` (default; region painted in its own background with asterisks in its own text colour) or Blur (pixelate). The remembered style also drives automatic redaction and "Hide all". Wording "blurred" → "hidden" | Owner found pixelation odd for text; `****` reads as a masked field. Blur stays for faces and images | Pixelate-only redaction |
| 2026-12-19 | Editor gains Highlighter (`H`, marker behind text) and Spotlight (`S`, dims everything outside) | Owner's daily use: highlight instead of boxing text | — |
| 2026-12-19 | Two hiding tools instead of Blur: **Redact** (`X`, `****` in the area's own colours; what Prism uses automatically) and **Mask** (`M`, solid opaque block, gray by default, 5 colours, remembered). No new blurs are made; old blur layers still render | Pixelation looked messy and can leak text; one purpose per tool keeps it fast | Blur tool; the Redact style switch. Ruler moves off `M` when it arrives in v0.4 |
| 2026-12-19 | v0.1 daily-use additions: thumbnail keys (E edit, L Library, Esc); the editor remembers tool, colour, size and marker; copies go out at screen size for high-DPI captures (setting, on by default; Save and Library keep full resolution); paste or drop images into the Library (`kind: 'pasted'`, scale read from PNG DPI); share-ready Frame in the editor (None, Soft, Dark, Spectrum) | Owner is a heavy daily user; each removes friction with zero or one control | — |
| 2026-12-19 | Library gets a minimal Settings popover (copy at screen size, link to Chrome's shortcut page) | Home for the one setting; the full Settings page (§5) comes with block list and storage meter later | — |
| 2026-12-19 | Clicking the toolbar icon opens a small menu (Capture…, Visible area, Full page, 4 recent captures, Open Library, Keyboard shortcuts) instead of capturing at once; the shortcut still captures directly. Keys: Enter/S, V, F, L. Protected pages explain why capture is unavailable | Owner wanted Library and options from the icon; the shortcut keeps the fast path | Icon click = capture |
| 2026-12-19 | Library organising: group by Date (Today, Yesterday, Last 7 days, Earlier this month, Month Year) or Site, remembered; search results and Trash stay ungrouped; the Sites filter stays | Find "that screenshot from two days ago" fast | — |
| 2026-12-19 | Names: a capture is named after the first heading inside what was captured (DOM, at capture time), else the page title; rename with R / double-click (Library) or by clicking the title (editor) | Owner request; names make search and downloads useful | Page-title names |
| 2026-12-19 | Saving uses the capture's name (made safe for every OS); optional location: Downloads, a subfolder of Downloads, or ask each time (any folder). `downloads` permission added | Chrome only lets extensions write inside Downloads without asking | `prism-<date>.png` names |
| 2026-12-19 | Type: the system font stack (SF Pro / Segoe UI) and `ui-monospace`, not Inter / JetBrains Mono | They weren't bundled, so text varied by machine; system fonts are native, sharp and free | §14.2 Inter / JetBrains Mono |
| 2026-12-19 | Motion pass (80–160 ms, off under Reduce motion): overlay dim and loupe fade in, thumbnails slide out, Library cards rise in once, toasts / preview / settings / secret warning animate in and out; selected options in segmented controls use a raised token in both themes | v1 UX polish after a screenshot audit of every surface in light and dark | — |
| 2026-12-19 | Flows record across page loads and sites via a content script registered only while a flow is on (needs `<all_urls>`, asked once from the toolbar menu); acts only in the flow's own tab. Pill is bottom-left (✓ ✗ Stop), not top-centre: the capture bar lives there. Marking from the thumbnail uses 1 / 2 (and buttons) while it's up, not global keys | Global 1/2 would fight page shortcuts; top-centre would collide with the overlay | §5.4 pill position and keys |
| 2026-12-19 | Flow action log keeps values only when they can't be sensitive: passwords, secrets, emails, phones and cards are recorded as "typed into X (hidden)" | Privacy by default (§12) | — |
| 2026-12-19 | Flow export as GIF: one frame per step (2 s, last 3.5 s), all frames one size (960 wide, tallest step capped at 600), caption band with outcome-coloured number, loops. Saved, not copied | Chrome's clipboard can't carry GIFs; a saved file drags into Slack, Linear, GitHub, Teams and plays | §7.5 adds GIF |
| 2026-12-19 | Flows drop pass / fail entirely (pill, thumbnail keys 1/2, flow page, Library, exports). An error on screen is kept as a plain fact on the step: "Page showed: …" | Judging every step was confusing; most flows are stories (repro, how-to), not test runs | §7 outcome marks removed |
| 2026-12-19 | While a flow records, the capture shortcut / pill **+ Step** / menu **Add step** take the visible page at once: no overlay, no clipboard, no capture thumbnail. The pill is the only UI: it shows the step just taken for 4 s with Undo (step leaves the flow, capture to Trash); Stop is renamed Done. Auto-capture parked | Two UIs (thumbnail + pill) and Copy/Save on a step made a step feel like a separate screenshot | §5.4, §7 step taking |
| 2026-12-19 | Library views: **All captures** (shots + flows, a flow as one deck card), **Shots** (individual shots only), **Flows** (flows only), **Sites** (a site's shots and flows; a flow counts once). Search matches a flow by its name or any step's text and shows the flow card. A flow's steps never appear as loose cards; the menu's Recent shows shots only. Flow card: Enter / double-click opens, ⌘C copies it as one image, ⇧⌘C as steps, ⌫ moves the flow and its steps to Trash | A flow is one thing; steps outside their flow are noise, but flows must still be found by date, site and search | §8 Library views |
| 2026-12-19 | Library layout, one control per question: **rail = where** (All sites, each site, then Settings, Trash; counts follow the tab), **tabs = what** (All · Screenshots · Flows), **View ▾ = how** (Group by Date / Site / None; Newest / Oldest first; remembered), **search** finds one thing (best match first, within the current site and tab). A summary line ("github.com · Flows · 3 ×") shows the narrowed view. "Shots" renamed Screenshots; "captures" dropped from labels | Kinds and sites in one rail list looked like the same kind of filter; a sort/filter menu would add noise every visit | §8 Library layout (supersedes the earlier views entry) |
| 2026-12-20 | Recording, first cut: **this tab** with tab sound (kept audible), 3-2-1 countdown (Enter skips), **5-minute limit** (badge amber at 4:30, stops itself at 5:00), MP4 when Chrome can write it. Controls live on the toolbar icon (badge timer; menu: Stop and open, Pause, Discard; `Alt+Shift+V`), never on the page, so nothing of Prism is in the video. On stop the video page opens: play, speed, trim (handles or I / O), **Save MP4** (trimmed via mediabunny), **GIF** (≤ 20 s), **Frame → screenshot**; drag the video out. Library gets a Videos tab; videos can't be copied (clipboard holds images and text only) | Recording is the other half of "show what happened"; an on-page pill would be recorded | §8.1 pill → toolbar icon; window / screen and mic next |
| 2026-12-20 | Recording adds **Camera** and **Mic** toggles under Record this tab (remembered). Chrome asks once, on a Prism page. Camera = a mirrored circle on the recorded page (an extension page framed in, so the permission is Prism's, not each site's), shown before the countdown, draggable, S / M / L, remembered position, follows page loads when Prism has all-sites access; recorded with the tab (the one intended exception to "nothing of Prism in the video"). Mic is mixed with the tab's sound; tab sound only is played back to you. Sites whose policy blocks cameras in frames show a note in the bubble | Asked for; a face and voice make a recording explain itself | §8.1 camera bubble moves from parked to in |
| 2026-12-20 | Recording start order: permission → live camera picture → countdown → recording → badge timer. Camera / mic on but not allowed: nothing starts; the permission page opens and, once allowed, returns to the tab and starts the recording. The bubble stays invisible until its picture is live. If the camera can't start (none, or the site blocks it), nothing is recorded and the page says why | A recording that started without its camera, and an empty circle, broke trust | §8.1 start sequence |
| 2026-12-20 | Navigation: one tab per Prism page. A page already open is switched to, never duplicated. The Library is one tab; from another Prism page (editor, flow, video) it opens in that same tab. Captures, flows and videos open next to the current tab. A video moved to Trash returns to the Library. Camera / Mic toggles: off never opens anything; on asks only for that device and only if not yet allowed; the permission page is one tab | Every click made a new tab; turning the camera off opened the permission page | §5 navigation |
| 2026-12-20 | Camera bubble keeps itself alive (paused → play; frozen 3 s or stopped → reconnect) and logs every mute / drop / reconnect to the diagnostics log, now reachable from Library → Settings → Diagnostics. Permission page says to choose "Allow while visiting the site" | Camera went dark mid-recording; leading suspect is Chrome's one-time "Allow this time" grant expiring when the permission page closes. Released to diagnose on real hardware | — |
| 2026-12-20 | Camera / Mic toggles are only settings. Permission is asked on the page being recorded, when you press Record: Prism's frame asks Chrome (its prompt appears on that page) and a short note points at it; no separate tab. Order: allowed and live → bubble (camera) → countdown → recording. Mic-only leaves nothing on screen. Camera lost mid-recording (reconnect once, 5 s): the recording pauses and the page says why. Inside a site's frame `navigator.permissions` answers for the site, so Prism trusts only what getUserMedia does. The separate permission page is removed | A settings click opened a tab; the self-closing permission page also revoked "Allow this time" mid-recording | Supersedes the permission-page entry |
| 2026-12-20 | **Console + network snapshot** with screenshots, only on tabs with **DevTools open** (no site access, nothing read elsewhere). Network = exactly DevTools' Network panel (Prism's DevTools page, `getHAR`, plus response text of fetch / XHR / document). Console = exactly Chrome's record, read by attaching the debugger for a moment *after* the capture (its bar never in the picture), replayed via Runtime / Log, objects previewed via Runtime.getProperties. Both cut at the frozen-frame moment. Masked before storing: cookie / authorization headers dropped, secret-like query values and secrets / emails / phones / cards in text → ****, bodies ≤ 64 KB. Editor: badge ("4 errors · 2 failed") opens a Console · Network drawer (levels, stacks, table with waterfall, headers / payload / response); Copy for issue (Markdown), Copy console, Save HAR. Thumbnail says what was kept | Needed for dev / QA bug reports; DevTools-open scoping avoids reading every tab | §9 moves from v0.3 later to now; `debugger` permission added |
| 2026-12-20 | Colour picker explains itself: the loupe shows "C copy color", and C turns it into "Copied #HEX ✓" (overlay stays open). Click in the overlay still captures the element under the pointer | Picker looked broken: no visible way to pick, no feedback, so a click captured instead | — |
| 2026-12-20 | **Edit text in a screenshot** (editor tool W): click a word Prism read, or drag across a few on one line, type, Enter. The old words are covered with their own background (sampled) and the new ones drawn in the system font at the original's size and weight (fitted from the whole line when its style agrees, else the words; weight = regular / semibold / bold whose width matches) and colour, on the same baseline. If the length changes, the rest of the line is redrawn right after it at the original spacing (no gap, no overlap). Non-destructive layer (`retext`): double-click to change again, weight switch in the panel; replaced words leave Live Text. Live-page text editing (before capture) considered and not built | User wants to change words in screenshots; image route works on any screenshot, including old ones | §5.3 editor tools |
| 2026-12-24 | **A capture that can't happen always says why** (0.5.2). On the page when Prism can draw there (a 6 s note); on Chrome's own pages and the Web Store, where it can't, the toolbar icon shows a red ! for 10 s with the reason as its title, and the menu opens with it. Reasons in plain words: Web Store, browser pages, files ("Allow access to file URLs"), too many captures, else "reload and try again". The menu greys out capture on the Web Store too (it used to look capturable), and says when Capture has no keyboard shortcut (Chrome gives none when another extension holds the keys), with a link to set them; other shortcuts may be cleared on purpose, so they aren't flagged | First user: "no error when failed to take the screenshot"; shortcuts silently missing after a clash | §5 failures |
| 2026-12-24 | Editor gets **Done** and **Discard changes**. Edits still save as you go; Done closes the editor and returns to the tab it was opened from (the captured page, or the Library), else the Library. Discard changes appears only after a change and puts the screenshot back as it was when the editor opened (Prism's hidden secrets stay hidden); it is undoable. Esc is not bound to either (it already cancels crop and text editing) | First user: "when editing a photo I have to close the tab if I don't want to. Cancel option?" | §5.3 editor |
| 2026-12-24 | Library: **click a picture to see it large** (a video plays, a flow opens); a double-click keeps the large view open. Every card's hover row has a visible **Delete** (to Trash, restorable), flows and videos too; the large view gets Delete as well. The eye icon is now a labelled **Preview** button. The hover row's **Text** button moved into the large view (**Copy text**, still ⇧⌘C) to keep the row readable | First user couldn't find how to delete (keyboard only) or view a screenshot large (an unlabelled eye on hover) | §8 Library |
| 2026-12-24 | "Flow" keeps its name but explains itself where you meet it: the menu says "A step-by-step guide: capture each screen, and Prism writes the steps from what you clicked and typed"; an empty pill says "press + Step at each screen"; the empty Flows tab explains what a flow makes and how to share it | First user: "users might not understand what the flow feature does". Name kept by choice | §7 flows |
