import { describe, expect, it } from 'vitest';
import { displayTitle, fileName } from '../captures';
import { cleanFolder } from '../prefs';

const c = (o: Partial<{ pageTitle: string; domain: string; title: string; heading: string }>) => ({ pageTitle: '', domain: '', ...o });

describe('capture names', () => {
  it('prefers your name, then the heading, then the page title without its site suffix', () => {
    expect(displayTitle(c({ title: 'Mine', heading: 'H', pageTitle: 'Page – Site' }))).toBe('Mine');
    expect(displayTitle(c({ heading: 'Account settings', pageTitle: 'Page – Site' }))).toBe('Account settings');
    expect(displayTitle(c({ pageTitle: 'Billing · Stripe – Dashboard' }))).toBe('Billing · Stripe');
    expect(displayTitle(c({ domain: 'example.com' }))).toBe('example.com');
  });

  it('makes file names safe on every OS', () => {
    expect(fileName(c({ title: 'Bug: login fails?' }))).toBe('Bug login fails.png');
    expect(fileName(c({ title: 'a/b\\\\c*d"e<f>g|h' }))).toBe('a b c d e f g h.png');
    expect(fileName(c({ title: '...' }))).toBe('Prism capture.png');
  });

  it('keeps download folders inside Downloads', () => {
    expect(cleanFolder('Prism/bugs')).toBe('Prism/bugs');
    expect(cleanFolder('/../../etc//passwd/')).toBe('etc/passwd');
    expect(cleanFolder('a:b?/c')).toBe('ab/c');
  });
});
