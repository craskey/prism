// A capture's default name: the first heading inside what was captured (SPEC change log 2026-12-19).
// Runs in the page at capture time, against the DOM, so it reads real text rather than OCR guesses.

import type { Rect } from './messages';

const MAX = 80;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

// Topmost visible heading that overlaps `region` (viewport px), within `root`. Undefined if none.
export function findHeading(region?: Rect, root: ParentNode = document): string | undefined {
  let best: { top: number; level: number; text: string } | undefined;
  for (const el of root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, [role="heading"]')) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (region && (r.right <= region.x || r.left >= region.x + region.width || r.bottom <= region.y || r.top >= region.y + region.height)) continue;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    const text = clean(el.innerText || el.textContent || '');
    if (!text) continue;
    const level = /^H(\d)$/.exec(el.tagName)?.[1] ? Number(el.tagName[1]) : Number(el.getAttribute('aria-level') ?? 2);
    // Higher on the page wins; on the same line, the bigger heading.
    if (!best || r.top < best.top - 4 || (Math.abs(r.top - best.top) <= 4 && level < best.level)) best = { top: r.top, level, text };
  }
  if (!best) return undefined;
  return best.text.length > MAX ? `${best.text.slice(0, MAX - 1).trimEnd()}…` : best.text;
}

// A visible error message inside `region` (viewport px): what a flow step suggests as ✗.
// Only explicit signals (alerts, assertive live regions, invalid fields), never class-name guesses.
export function findAlert(region?: Rect, root: ParentNode = document): string | undefined {
  const inRegion = (r: DOMRect) =>
    r.width > 0 && r.height > 0 && (!region || (r.right > region.x && r.left < region.x + region.width && r.bottom > region.y && r.top < region.y + region.height));
  for (const el of root.querySelectorAll<HTMLElement>('[role="alert"], [aria-live="assertive"]')) {
    const text = clean(el.innerText || '');
    if (text && inRegion(el.getBoundingClientRect())) return text.length > MAX ? `${text.slice(0, MAX - 1)}…` : text;
  }
  for (const el of root.querySelectorAll<HTMLElement>('[aria-invalid="true"]')) {
    if (!inRegion(el.getBoundingClientRect())) continue;
    const label = clean((el as HTMLInputElement).labels?.[0]?.innerText || el.getAttribute('aria-label') || (el as HTMLInputElement).name || '');
    return label ? `${label} is invalid` : 'A field is invalid';
  }
  return undefined;
}
