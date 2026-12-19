// Finding sensitive content on the live page at capture time (SPEC §12).
// Secrets are blurred automatically (do + undo); personal details are suggested (ghost).
// Everything runs locally against the DOM, so boxes are exact rather than guessed from pixels.

import type { Rect } from './messages';

export type SensitiveKind = 'secret' | 'card' | 'email' | 'phone';
export type Sensitive = { kind: SensitiveKind; box: Rect };

// Blurred without asking; the rest are offered.
export const AUTO_BLUR: SensitiveKind[] = ['secret', 'card'];

const KNOWN_KEYS =
  /(?<![\w-])(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36})(?![\w-])/g;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
// Long random-looking tokens. Mixed case and digits keeps out words, hex hashes and plain IDs.
const TOKEN = /(?<![\w-])[A-Za-z0-9_-]{32,}(?![\w-])/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}\b/g;
const CARD = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;
// Not part of a longer run of digit groups (that's a card or account number, not a phone).
const PHONE = /(?<![\w+])(?<!\d[\s.-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]?\d{3,4}(?![\w])(?![\s.-]?\d)/g;

function luhn(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

const randomLooking = (s: string) => /[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s);

export type Match = { kind: SensitiveKind; start: number; end: number };

export function findSensitive(text: string): Match[] {
  const out: Match[] = [];
  const taken = (s: number, e: number) => out.some((m) => s < m.end && e > m.start);
  const add = (kind: SensitiveKind, re: RegExp, ok: (s: string) => boolean = () => true) => {
    for (const m of text.matchAll(re)) {
      const s = m.index!;
      const e = s + m[0].length;
      if (!taken(s, e) && ok(m[0])) out.push({ kind, start: s, end: e });
    }
  };
  // Most specific first, so a key isn't also reported as a "token".
  add('secret', KNOWN_KEYS);
  add('secret', JWT);
  add('secret', TOKEN, randomLooking);
  add('email', EMAIL);
  add('card', CARD, (s) => {
    const d = s.replace(/\D/g, '');
    return d.length >= 13 && d.length <= 19 && luhn(d);
  });
  add('phone', PHONE, (s) => {
    const n = s.replace(/\D/g, '').length;
    return n >= 10 && n <= 15;
  });
  return out.sort((a, b) => a.start - b.start);
}

// Inputs whose content is a password even when shown as plain text ("show password").
export function isPasswordLike(el: Element): el is HTMLInputElement {
  if (!(el instanceof HTMLInputElement)) return false;
  if (el.type === 'password') return true;
  if (el.type !== 'text' && el.type !== '') return false;
  const ac = el.autocomplete.toLowerCase();
  if (ac.includes('current-password') || ac.includes('new-password') || ac.includes('one-time-code')) return true;
  return /pass(word|code)?|pwd|secret|\bpin\b/i.test(`${el.name} ${el.id} ${el.getAttribute('aria-label') ?? ''} ${el.placeholder}`);
}

// From computed border and padding: for form fields Chrome's clientLeft already includes the padding,
// so adding padding to it would leave the first characters uncovered.
function textArea(el: HTMLElement, r: DOMRect): Rect {
  const s = getComputedStyle(el);
  const left = parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft);
  const top = parseFloat(s.borderTopWidth) + parseFloat(s.paddingTop);
  const right = parseFloat(s.borderRightWidth) + parseFloat(s.paddingRight);
  const bottom = parseFloat(s.borderBottomWidth) + parseFloat(s.paddingBottom);
  return { x: r.x + left, y: r.y + top, width: Math.max(1, r.width - left - right), height: Math.max(1, r.height - top - bottom) };
}

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'VIDEO', 'IMG']);

// All sensitive spans in the document, as viewport rects (CSS px).
// `within` limits the scan to a region (the visible viewport for normal captures);
// `root` to one element's contents (a scrolling box).
export function scanDocument(skip?: Element, within?: Rect, root: Element = document.body): { kind: SensitiveKind; rect: Rect }[] {
  const found: { kind: SensitiveKind; rect: Rect }[] = [];
  const visible = (r: DOMRect) =>
    r.width > 0 && r.height > 0 && (!within || (r.right > within.x && r.left < within.x + within.width && r.bottom > within.y && r.top < within.y + within.height));
  const toRect = (r: DOMRect): Rect => ({ x: r.x, y: r.y, width: r.width, height: r.height });

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      const p = n.parentElement;
      if (!p || SKIP.has(p.tagName) || (skip && skip.contains(p))) return NodeFilter.FILTER_REJECT;
      return n.nodeValue && n.nodeValue.trim().length >= 6 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const matches = findSensitive(n.nodeValue!);
    if (!matches.length) continue;
    for (const m of matches) {
      range.setStart(n, m.start);
      range.setEnd(n, m.end);
      // One rect per line when a match wraps.
      for (const r of range.getClientRects()) if (visible(r)) found.push({ kind: m.kind, rect: toRect(r) });
    }
  }

  // Field values aren't text nodes; a field holding a secret (or any password) is covered across its
  // text area (inside border and padding), so the field keeps its frame and **** matches the text size.
  for (const el of root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')) {
    if (skip?.contains(el) || !el.value) continue;
    const r = el.getBoundingClientRect();
    if (!visible(r)) continue;
    const kind: SensitiveKind | undefined = isPasswordLike(el) ? 'secret' : findSensitive(el.value)[0]?.kind;
    if (kind) found.push({ kind, rect: textArea(el, r) });
  }
  return found;
}

// "Show password" turns a field into plain text; mask it while Prism takes the picture.
const MASK_ATTR = 'data-prism-masked';
export function maskPasswords() {
  for (const el of document.querySelectorAll('input')) {
    if (!isPasswordLike(el) || el.type === 'password' || !el.value) continue;
    el.setAttribute(MASK_ATTR, el.style.getPropertyValue('-webkit-text-security'));
    el.style.setProperty('-webkit-text-security', 'disc', 'important');
  }
}
export function unmaskPasswords() {
  for (const el of document.querySelectorAll<HTMLElement>(`[${MASK_ATTR}]`)) {
    const prev = el.getAttribute(MASK_ATTR)!;
    if (prev) el.style.setProperty('-webkit-text-security', prev);
    else el.style.removeProperty('-webkit-text-security');
    el.removeAttribute(MASK_ATTR);
  }
}

// Map viewport rects into a capture's image pixels: only what falls inside `region`, clipped to it.
export function toImage(found: { kind: SensitiveKind; rect: Rect }[], region: Rect, scale: number): Sensitive[] {
  const out: Sensitive[] = [];
  for (const f of found) {
    const x0 = Math.max(f.rect.x, region.x);
    const y0 = Math.max(f.rect.y, region.y);
    const x1 = Math.min(f.rect.x + f.rect.width, region.x + region.width);
    const y1 = Math.min(f.rect.y + f.rect.height, region.y + region.height);
    if (x1 - x0 < 2 || y1 - y0 < 2) continue;
    // A little padding so letter edges don't peek out of the blur.
    const pad = 2;
    out.push({
      kind: f.kind,
      box: {
        x: Math.max(0, (x0 - region.x - pad) * scale),
        y: Math.max(0, (y0 - region.y - pad) * scale),
        width: (x1 - x0 + pad * 2) * scale,
        height: (y1 - y0 + pad * 2) * scale,
      },
    });
  }
  return out;
}
