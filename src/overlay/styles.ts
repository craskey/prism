// Overlay styles (SPEC §5.1, §5.2, §14). Lives inside a closed shadow root, so page CSS can't reach it.

export const CSS = /* css */ `
:host { all: initial; }
* { box-sizing: border-box; }
.root {
  --ink: #0E0E12; --surface: #17171D; --surface-2: #1F1F27; --line: #26262E;
  --text: #ECECF1; --muted: #8B8B97; --signal: #6B8AFF; --on-signal: #0E0E12; --fail: #FF6B6B;
  --ease: cubic-bezier(.2,.8,.2,1); --fast: 80ms; --base: 120ms;
  font: 13px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
  color: var(--text);
  position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;
}
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }

/* Stage: the frozen frame and everything drawn on it. */
.stage { position: absolute; inset: 0; pointer-events: auto; cursor: crosshair; }
.stage[hidden] { display: none; }
.stage.element { cursor: default; }
.frame { position: absolute; inset: 0; width: 100%; height: 100%; }
.dim { position: absolute; inset: 0; background: rgba(14,14,18,.45); animation: fade var(--base) var(--ease); }
@keyframes fade { from { opacity: 0; } }
.sel {
  position: absolute; outline: 1.5px solid var(--signal);
  box-shadow: 0 0 0 100vmax rgba(14,14,18,.45);
  transition: outline-color 80ms var(--ease);
}
.sel.snap { outline-color: #fff; }
.size {
  position: absolute; right: 0; top: calc(100% + 6px);
  padding: 2px 6px; border-radius: 4px; background: var(--surface); border: 1px solid var(--line);
  font-size: 11px; color: var(--text); white-space: nowrap;
}
.hl { position: absolute; border: 2px solid var(--signal); background: rgba(107,138,255,.12); border-radius: 2px; transition: all 60ms linear; }
.hl.box { border-style: dashed; background: rgba(107,138,255,.08); }
.hl span {
  position: absolute; top: -24px; left: -2px; padding: 2px 6px; border-radius: 4px;
  background: var(--signal); color: var(--on-signal); font-size: 11px; white-space: nowrap;
}

/* Loupe: 8x magnifier of the frozen frame. */
.loupe { position: absolute; width: 120px; pointer-events: none; animation: fade var(--fast) var(--ease); }
.loupe canvas {
  display: block; width: 120px; height: 120px; border-radius: 10px;
  border: 1px solid var(--line); box-shadow: 0 8px 24px rgba(0,0,0,.35); image-rendering: pixelated;
}
.loupe .info {
  margin-top: 6px; padding: 3px 6px; border-radius: 6px; background: var(--surface); border: 1px solid var(--line);
  font-size: 11px; color: var(--muted); display: flex; justify-content: space-between; gap: 6px;
  white-space: nowrap; width: max-content; min-width: 100%;
}
.loupe .info b { color: var(--text); font-weight: 500; }
.loupe .chip { display: inline-block; width: 10px; height: 10px; border-radius: 2px; vertical-align: -1px; margin-right: 4px; border: 1px solid rgba(255,255,255,.2); }
.loupe .pick { margin-top: 4px; padding: 3px 6px; border-radius: 6px; background: var(--surface); border: 1px solid var(--line);
  font-size: 11px; color: var(--muted); width: max-content; }
.loupe .pick kbd { font: 10px/1 var(--mono); color: var(--text); padding: 1px 4px; border: 1px solid var(--line); border-radius: 4px; }
.loupe .pick.done { color: var(--pass, #3DF5B0); border-color: currentColor; }

/* Command bar. */
.bar {
  position: absolute; top: 16px; left: 50%; transform: translateX(-50%);
  display: flex; align-items: center; gap: 2px; padding: 4px;
  background: var(--surface); border: 1px solid var(--line); border-radius: 10px;
  box-shadow: 0 8px 24px rgba(0,0,0,.35); cursor: default;
  animation: drop 120ms var(--ease);
}
@keyframes drop { from { opacity: 0; transform: translate(-50%, -6px); } }
.bar button {
  all: unset; cursor: pointer; display: flex; align-items: center; gap: 6px;
  height: 30px; padding: 0 10px; border-radius: 6px; color: var(--text); font-weight: 500;
  transition: background 80ms var(--ease), color 80ms var(--ease);
}
.bar button:hover { background: var(--surface-2); }
.bar button:focus-visible { outline: 2px solid var(--signal); outline-offset: 2px; }
.bar button.on { background: rgba(107,138,255,.16); color: var(--signal); }
.bar svg { width: 16px; height: 16px; flex: none; }
.bar kbd { font: 11px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--muted); padding: 2px 4px; border: 1px solid var(--line); border-radius: 4px; }
.bar .sep { width: 1px; height: 18px; background: var(--line); margin: 0 4px; }
.hint {
  position: absolute; top: 62px; left: 50%; transform: translateX(-50%);
  padding: 4px 10px; border-radius: 6px; background: rgba(23,23,29,.85); color: var(--muted);
  font-size: 12px; white-space: nowrap; cursor: default;
}

/* Countdown for delayed capture. Hidden right before the shot. */
.count {
  position: absolute; left: 50%; bottom: 32px; transform: translateX(-50%);
  min-width: 64px; padding: 10px 18px; border-radius: 10px; text-align: center;
  background: var(--surface); border: 1px solid var(--line); box-shadow: 0 8px 24px rgba(0,0,0,.35);
  font-size: 28px; font-weight: 600;
}
.count[hidden] { display: none; }

/* Shutter. */
.flash { position: absolute; inset: 0; background: #fff; opacity: 0; pointer-events: none; }
.flash.on { animation: flash 80ms ease-out; }
@keyframes flash { 0% { opacity: .1; } 100% { opacity: 0; } }

/* Quick-access thumbnails (SPEC §5.2). */
.thumbs { position: absolute; right: 16px; bottom: 16px; display: flex; flex-direction: column-reverse; gap: 8px; }
.thumb {
  width: 248px; padding: 8px; pointer-events: auto;
  background: var(--surface); border: 1px solid var(--line); border-radius: 10px;
  box-shadow: 0 8px 24px rgba(0,0,0,.35);
  animation: rise 120ms var(--ease);
}
@keyframes rise { from { opacity: 0; transform: translateY(12px); } }
.thumb.out { animation: leave var(--base) var(--ease) forwards; }
@keyframes leave { to { opacity: 0; transform: translateX(16px); } }
.thumb canvas { display: block; width: 100%; height: 132px; border-radius: 6px; background: var(--ink); cursor: pointer; }
.thumb .status { margin: 8px 2px 6px; font-size: 12px; color: var(--muted); }
.thumb .status b { color: var(--text); font-weight: 500; }
.thumb .status.fail b { color: var(--fail); }
.thumb .status .dev { display: block; margin-top: 2px; }
.thumb .status .dev.bad { color: var(--fail); }
.thumb .actions { display: flex; gap: 2px; position: relative; }
.thumb button {
  all: unset; cursor: pointer; flex: 1; text-align: center; height: 28px; line-height: 28px;
  border-radius: 6px; font-weight: 500; color: var(--text); transition: background 80ms var(--ease);
}
.thumb button:hover { background: var(--surface-2); }
.thumb button:focus-visible { outline: 2px solid var(--signal); outline-offset: 2px; }
.thumb button.more { flex: 0 0 32px; }
.thumb kbd { font: 10px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--muted); padding: 1px 4px; margin-left: 2px; border: 1px solid var(--line); border-radius: 4px; }
.menu {
  position: absolute; right: 0; bottom: 34px; min-width: 180px; padding: 4px;
  background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.35);
}
.menu[hidden] { display: none; }
.menu button { display: block; width: 100%; text-align: left; padding: 0 10px; }

/* Viewer: a capture shown large, from a click on its thumbnail. */
.viewer { position: absolute; inset: 0; pointer-events: auto; background: rgba(14,14,18,.85); animation: fade var(--base) var(--ease); }
.viewer .scroll { position: absolute; inset: 0; overflow: auto; overscroll-behavior: contain; display: flex; padding: 56px 24px; outline: none; }
.viewer canvas { display: block; flex: none; margin: auto; border-radius: 6px; box-shadow: 0 8px 24px rgba(0,0,0,.35); cursor: zoom-in; }
.viewer.zoomed canvas { cursor: zoom-out; }
.viewer canvas.dragging { cursor: grabbing; }
.viewer .tools {
  position: absolute; top: 10px; right: 24px; display: flex; gap: 2px; padding: 3px;
  background: var(--surface); border: 1px solid var(--line); border-radius: 10px;
}
.viewer button { all: unset; cursor: pointer; padding: 0 10px; height: 28px; line-height: 28px; border-radius: 6px; font-weight: 500; }
.viewer .zoom { min-width: 36px; text-align: center; font-variant-numeric: tabular-nums; }
.viewer button:hover { background: var(--surface-2); }
.viewer button:focus-visible { outline: 2px solid var(--signal); outline-offset: 2px; }
.viewer kbd { font: 10px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--muted); padding: 1px 4px; margin-left: 2px; border: 1px solid var(--line); border-radius: 4px; }

@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
`;
