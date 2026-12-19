import { describe, expect, it } from 'vitest';
import { caption } from '../flows';

describe('flow captions', () => {
  it('reads like a person wrote it', () => {
    expect(
      caption([
        { kind: 'nav', url: 'https://app.acme.com/login' },
        { kind: 'click', label: 'Email' },
        { kind: 'type', label: 'Email', value: 'j' },
        { kind: 'type', label: 'Email', value: 'jane@acme.com' },
        { kind: 'click', label: 'Password' },
        { kind: 'type', label: 'Password', masked: true },
        { kind: 'click', label: 'Log in' },
        { kind: 'submit', label: 'Sign in form' },
        { kind: 'nav', url: 'https://app.acme.com/loading' },
        { kind: 'nav', url: 'https://app.acme.com/dashboard?tab=home' },
      ]),
    ).toBe('Went to **/login** · Typed into **Email** · Typed into **Password** (hidden) · Clicked **Log in** · Went to **/dashboard?tab=home**');
  });

  it('covers selects and checkboxes', () => {
    expect(
      caption([
        { kind: 'select', label: 'Plan', value: 'Pro' },
        { kind: 'check', label: 'I agree', checked: true },
      ]),
    ).toBe('Chose **Pro** in **Plan** · Checked **I agree**');
  });
});
