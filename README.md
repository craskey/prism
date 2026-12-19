# Prism

Beyond pixels. Chrome + Edge extension. The product spec is in [SPEC.md](SPEC.md) (frozen).

## Develop

```sh
pnpm install
pnpm dev          # opens Chrome with Prism loaded, hot reload
pnpm build        # production build → .output/chrome-mv3
pnpm check        # type-check
```

## Test

```sh
pnpm test:e2e     # builds the test build, runs Playwright against Chromium with Prism loaded
pnpm pages        # test pages for trying by hand: http://localhost:5174 (child frame on 127.0.0.1:5175)
```

Specs live in `e2e/`. The test build (`--mode test`) exposes a hook so tests can do what the shortcut does.
Full page method B (tab capture) needs a real shortcut press, so it is tried by hand: open a test page,
press `Alt+Shift+S`, then `G`. Results collect on the results page (button in the overlay).
