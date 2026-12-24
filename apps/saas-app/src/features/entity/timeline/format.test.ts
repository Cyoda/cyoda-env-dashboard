import { describe, expect, it } from 'vitest';
import type { Version } from '../lib/versions';
import { fitsLine, matchesFilter } from './format';

const BERLIN = { timeZone: 'Europe/Berlin', now: new Date('2026-12-22T12:00:00Z') };

const version = (more: Partial<Version> = {}): Version => ({
  number: 3, transactionId: 'c', time: '2026-12-14T08:12:00Z', person: 'ada', kind: 'saved',
  transitions: ['SEND'], state: 'SENT', ...more,
});

describe('fitsLine', () => {
  it('fits every version at 104 px each', () => {
    expect(fitsLine(1040, 10)).toBe(true);
    expect(fitsLine(1039, 10)).toBe(false);
    expect(fitsLine(104, 1)).toBe(true);
  });
});

describe('matchesFilter', () => {
  it('matches person, transition, state and date, ignoring case', () => {
    const v = version();
    for (const text of ['ADA', 'send', 'sent', '14 Dec', '14 dec', '2026-12-14', '  ada  ', '']) {
      expect(matchesFilter(v, text, BERLIN), text).toBe(true);
    }
    for (const text of ['bob', 'PAY', '15 Dec', '2026-12-15']) expect(matchesFilter(v, text, BERLIN), text).toBe(false);
  });

  it('matches a date from its start only: 4 Dec is not 14 or 24 Dec, 1 Dec is not 11, 21 or 31 Dec', () => {
    const on = (day: number) => version({ time: `2026-12-${String(day).padStart(2, '0')}T12:00:00Z` });
    expect(matchesFilter(on(4), '4 Dec', BERLIN)).toBe(true);
    for (const day of [14, 24]) expect(matchesFilter(on(day), '4 Dec', BERLIN), `${day}`).toBe(false);
    expect(matchesFilter(on(1), '1 Dec', BERLIN)).toBe(true);
    for (const day of [11, 21, 31]) expect(matchesFilter(on(day), '1 Dec', BERLIN), `${day}`).toBe(false);
    expect(matchesFilter(on(14), '2026-12', BERLIN)).toBe(true);
    expect(matchesFilter(on(14), '12-14', BERLIN)).toBe(false);
  });

  it('matches person, transition and state anywhere in them', () => {
    const v = version({ person: 'grace', transitions: ['RESEND'], state: 'UNSENT' });
    for (const text of ['ace', 'send', 'nse']) expect(matchesFilter(v, text, BERLIN), text).toBe(true);
  });

  it('matches Created, loopback and Deleted', () => {
    expect(matchesFilter(version({ kind: 'created', transitions: [] }), 'created', BERLIN)).toBe(true);
    expect(matchesFilter(version({ transitions: [] }), 'loopback', BERLIN)).toBe(true);
    expect(matchesFilter(version({ transitions: ['Auto'], loopback: true }), 'loopback', BERLIN)).toBe(true);
    expect(matchesFilter(version({ kind: 'deleted', transitions: [], transactionId: undefined }), 'deleted', BERLIN)).toBe(true);
  });
});
