import { dayKey, dayWithYear, type TimeOptions } from '../../../components/time';
import { versionLabel, type Version } from '../lib/versions';

export { clockText, dayHeading, dayKey, utcText, whenText, zoneName, type TimeOptions } from '../../../components/time';

/** About this much room per version on the line. */
export const LINE_ENTRY = 104;

/** Every version fits on the line at 104 px each. */
export function fitsLine(width: number, count: number): boolean {
  return count * LINE_ENTRY <= width;
}

/**
 * The filter of the list: person, transition or state anywhere in them, or the date from its start, as
 * "14 Dec" or "2026-12-14" (so "4 Dec" is not the 14th).
 */
export function matchesFilter(version: Version, filter: string, options: TimeOptions = {}): boolean {
  const wanted = filter.trim().toLowerCase();
  if (wanted === '') return true;
  const words = [version.person ?? '', versionLabel(version), version.state ?? ''];
  if (words.some((word) => word.toLowerCase().includes(wanted))) return true;
  const day = dayWithYear(version.time, options);
  if (day === undefined) return false;
  const days = [day, dayKey(version.time, options)];
  return days.some((d) => d.toLowerCase().startsWith(wanted));
}
