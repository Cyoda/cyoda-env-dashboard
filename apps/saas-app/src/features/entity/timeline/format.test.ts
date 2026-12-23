import { describe, expect, it } from 'vitest';
import type { Version } from '../lib/versions';
import { dayHeading, dayKey, fitsLine, matchesFilter, utcText, whenText, zoneName } from './format';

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

describe('times', () => {
  it('writes a time of this year in the given zone, without the year', () => {
    expect(whenText('2026-12-14T08:12:00Z', BERLIN)).toBe('14 Dec 09:12');
  });

  it('adds the year when it is not this year', () => {
    expect(whenText('2025-03-02T23:05:00Z', BERLIN)).toBe('3 Mar 2025 00:05');
  });

  it('gives UTC for the tooltip', () => {
    expect(utcText('2026-12-14T08:12:00Z')).toBe('2026-12-14 08:12 UTC');
  });

  it('heads a day, with the year only when it is not this year', () => {
    expect(dayHeading('2026-12-14T08:12:00Z', BERLIN)).toBe('Monday 14 December');
    expect(dayHeading('2025-12-14T08:12:00Z', BERLIN)).toBe('Sunday 14 December 2025');
  });

  it('keys a day in the zone', () => {
    expect(dayKey('2026-12-14T23:30:00Z', BERLIN)).toBe('2026-12-15');
  });

  it('returns text it cannot read as it is', () => {
    expect(whenText('soon', BERLIN)).toBe('soon');
    expect(utcText('soon')).toBe('soon');
  });

  it('names the browser zone', () => {
    expect(zoneName()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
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

  it('matches Created, Saved and Deleted', () => {
    expect(matchesFilter(version({ kind: 'created', transitions: [] }), 'created', BERLIN)).toBe(true);
    expect(matchesFilter(version({ transitions: [] }), 'saved', BERLIN)).toBe(true);
    expect(matchesFilter(version({ kind: 'deleted', transitions: [], transactionId: undefined }), 'deleted', BERLIN)).toBe(true);
  });
});
