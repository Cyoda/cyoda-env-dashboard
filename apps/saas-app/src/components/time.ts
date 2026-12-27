/**
 * Times as the dashboard shows them: in the browser's zone, short, with UTC for the tooltip. The entity
 * viewer and the list of entities write them the same way.
 */

/** The zone to write times in, and the moment that tells what "this year" is. Both are for tests. */
export interface TimeOptions {
  /** IANA zone; none for the browser's. */
  timeZone?: string;
  now?: Date;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: string;
  minute: string;
  second: string;
  weekday: string;
}

const formats = new Map<string, Intl.DateTimeFormat>();

function formatFor(timeZone: string | undefined): Intl.DateTimeFormat {
  const key = timeZone ?? '';
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'long',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formats.set(key, format);
  }
  return format;
}

function partsOf(date: Date, timeZone: string | undefined): Parts {
  const read: Record<string, string> = {};
  for (const part of formatFor(timeZone).formatToParts(date)) read[part.type] = part.value;
  return {
    year: Number(read.year),
    month: Number(read.month),
    day: Number(read.day),
    hour: read.hour,
    minute: read.minute,
    second: read.second,
    weekday: read.weekday,
  };
}

/** cyoda-go writes nanoseconds; a browser may read no more than milliseconds. */
function read(time: string): Date | undefined {
  const date = new Date(time.replace(/(\.[0-9]{3})[0-9]+/, '$1'));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function thisYear(options: TimeOptions): number {
  return partsOf(options.now ?? new Date(), options.timeZone).year;
}

/** "14 Dec", or "14 Dec 2025" when it is not this year. */
function dayText(p: Parts, year: number): string {
  return `${p.day} ${MONTHS[p.month - 1]}${p.year === year ? '' : ` ${p.year}`}`;
}

/** "14 Dec 09:12" in the browser's zone; the year only when it is not this year. */
export function whenText(time: string, options: TimeOptions = {}): string {
  const date = read(time);
  if (!date) return time;
  const p = partsOf(date, options.timeZone);
  return `${dayText(p, thisYear(options))} ${p.hour}:${p.minute}`;
}

/** "26 Dec 14:29:38" in the browser's zone; the year only when it is not this year. */
export function secondText(time: string, options: TimeOptions = {}): string {
  const date = read(time);
  if (!date) return time;
  const p = partsOf(date, options.timeZone);
  return `${dayText(p, thisYear(options))} ${p.hour}:${p.minute}:${p.second}`;
}

/** "09:12" in the browser's zone. */
export function clockText(time: string, options: TimeOptions = {}): string {
  const date = read(time);
  if (!date) return time;
  const p = partsOf(date, options.timeZone);
  return `${p.hour}:${p.minute}`;
}

/** "2026-12-14 08:12 UTC", for the tooltip. */
export function utcText(time: string): string {
  const date = read(time);
  return date ? `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC` : time;
}

/** "Monday 14 December", the year added when it is not this year. */
export function dayHeading(time: string, options: TimeOptions = {}): string {
  const date = read(time);
  if (!date) return time;
  const p = partsOf(date, options.timeZone);
  return `${p.weekday} ${p.day} ${LONG_MONTHS[p.month - 1]}${p.year === thisYear(options) ? '' : ` ${p.year}`}`;
}

/** "2026-12-14": the day in the browser's zone. */
export function dayKey(time: string, options: TimeOptions = {}): string {
  const date = read(time);
  if (!date) return time;
  const p = partsOf(date, options.timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** "14 Dec 2026": the day in the browser's zone, always with its year. Undefined for text it cannot read. */
export function dayWithYear(time: string, options: TimeOptions = {}): string | undefined {
  const date = read(time);
  if (!date) return undefined;
  const p = partsOf(date, options.timeZone);
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}`;
}

/** The browser's time zone, e.g. "Europe/Berlin". */
export function zoneName(): string | undefined {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
}
