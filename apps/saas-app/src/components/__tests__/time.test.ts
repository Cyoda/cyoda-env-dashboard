import { describe, expect, it } from 'vitest';
import { dayHeading, dayKey, dayWithYear, secondText, utcText, whenText, zoneName } from '../time';

const BERLIN = { timeZone: 'Europe/Berlin', now: new Date('2026-12-22T12:00:00Z') };

describe('times', () => {
  it('writes a time of this year in the given zone, without the year', () => {
    expect(whenText('2026-12-14T08:12:00Z', BERLIN)).toBe('14 Dec 09:12');
  });

  it('writes a time to the second', () => {
    expect(secondText('2026-12-26T13:29:38.940512Z', BERLIN)).toBe('26 Dec 14:29:38');
    expect(secondText('2025-12-26T13:29:08Z', BERLIN)).toBe('26 Dec 2025 14:29:08');
    expect(secondText('soon', BERLIN)).toBe('soon');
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

  it('writes the day with its year', () => {
    expect(dayWithYear('2026-12-14T23:30:00Z', BERLIN)).toBe('15 Dec 2026');
    expect(dayWithYear('soon', BERLIN)).toBeUndefined();
  });

  it('reads the nanoseconds of cyoda-go', () => {
    expect(whenText('2026-12-24T04:43:32.058195845Z', BERLIN)).toBe('24 Dec 05:43');
    expect(utcText('2026-12-24T04:43:32.058195845Z')).toBe('2026-12-24 04:43 UTC');
  });

  it('names the browser zone', () => {
    expect(zoneName()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });
});
