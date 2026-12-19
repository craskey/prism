import { describe, expect, it } from 'vitest';
import { findSensitive } from '../redact';

const kinds = (s: string) => findSensitive(s).map((m) => [m.kind, s.slice(m.start, m.end)]);

describe('findSensitive', () => {
  it('finds provider API keys', () => {
    expect(kinds('key: sk-ant-api03-AbCdEf1234567890XyZaBcDeF done')).toEqual([['secret', 'sk-ant-api03-AbCdEf1234567890XyZaBcDeF']]);
    expect(kinds('ghp_abcdefghijklmnopqrstuvwxyz0123456789')).toEqual([['secret', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789']]);
    expect(kinds('AWS AKIAIOSFODNN7EXAMPLE here')).toEqual([['secret', 'AKIAIOSFODNN7EXAMPLE']]);
    expect(kinds('stripe sk_live_51HxYzAbCdEfGhIjKlMn')).toEqual([['secret', 'sk_live_51HxYzAbCdEfGhIjKlMn']]);
  });

  it('finds JWTs and random-looking tokens', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    expect(kinds(`Bearer ${jwt}`)).toEqual([['secret', jwt]]);
    expect(kinds('token=Xk9fQ2mLp7RtZ4vBn8WcYd3HsJ6aGe1U')).toEqual([['secret', 'Xk9fQ2mLp7RtZ4vBn8WcYd3HsJ6aGe1U']]);
  });

  it('leaves ordinary text, hex hashes and plain IDs alone', () => {
    expect(kinds('The quick brown fox jumps over the lazy dog.')).toEqual([]);
    expect(kinds('commit 9fceb02d0ae598e95dc970b74767f19372d61af8')).toEqual([]);
    expect(kinds('order 1234567890123456789012345678901234')).toEqual([]);
    expect(kinds('Version 2026.12.19, build 4471')).toEqual([]);
    expect(kinds('antidisestablishmentarianismisaverylongword')).toEqual([]);
  });

  it('finds emails', () => {
    expect(kinds('Write to jane.doe+qa@acme.co.uk today')).toEqual([['email', 'jane.doe+qa@acme.co.uk']]);
  });

  it('finds card numbers only when the checksum is valid', () => {
    expect(kinds('Card 4242 4242 4242 4242 exp 12/30')).toEqual([['card', '4242 4242 4242 4242']]);
    expect(kinds('Card 4242 4242 4242 4241')).toEqual([]);
  });

  it('finds phone numbers with enough digits', () => {
    expect(kinds('Call +1 415-555-0132 now')).toEqual([['phone', '+1 415-555-0132']]);
    expect(kinds('Call (020) 7946 0958')).toEqual([['phone', '(020) 7946 0958']]);
    expect(kinds('Room 12-34')).toEqual([]);
  });
});
