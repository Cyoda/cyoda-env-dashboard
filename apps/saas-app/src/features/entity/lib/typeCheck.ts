import { ExactNumber } from '../../../api/exactJson';
import { kindOf, type Json } from './json';
import { choices, type ModelNode } from './model';

export type Checked = { value: Json } | { problem: string };

const NUMBER = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/** A number as digits and a power of ten: value = sign * digits * 10^exponent, trailing zeros of digits removed. */
interface Decimal {
  negative: boolean;
  digits: bigint;
  length: number;
  exponent: number;
}

function readDecimal(text: string): Decimal | undefined {
  const m = NUMBER.exec(text);
  if (!m) return undefined;
  const fraction = m[3] ?? '';
  let digitText = (m[2] + fraction).replace(/^0+(?=\d)/, '');
  let exponent = Number(m[4] ?? '0') - fraction.length;
  if (!Number.isSafeInteger(exponent)) return undefined;
  if (/^0+$/.test(digitText)) return { negative: m[1] === '-', digits: 0n, length: 0, exponent: 0 };
  const trimmed = digitText.replace(/0+$/, '');
  exponent += digitText.length - trimmed.length;
  digitText = trimmed;
  return { negative: m[1] === '-', digits: BigInt(digitText), length: digitText.length, exponent };
}

const pow10 = (n: number): bigint => 10n ** BigInt(n);

/** Is |value| * 10^shift within `limit`? Never builds a number with more than about 60 digits. */
function withinMagnitude(d: Decimal, shift: number, limit: bigint): boolean {
  if (d.digits === 0n) return true;
  const size = d.length + d.exponent + shift; // number of digits left of the point
  const limitSize = limit.toString().length;
  if (size > limitSize) return false;
  if (size < -2) return true;
  const e = d.exponent + shift;
  return e >= 0 ? d.digits * pow10(e) <= limit : d.digits <= limit * pow10(-e);
}

const isWhole = (d: Decimal): boolean => d.digits === 0n || d.exponent >= 0;

function boundedInteger(d: Decimal, low: bigint, high: bigint): boolean {
  if (!isWhole(d)) return false;
  return d.negative ? withinMagnitude(d, 0, -low) : withinMagnitude(d, 0, high);
}

const INT_MIN = -(2n ** 31n);
const INT_MAX = 2n ** 31n - 1n;
const LONG_MIN = -(2n ** 63n);
const LONG_MAX = 2n ** 63n - 1n;
const BIG_MIN = -(2n ** 127n);
const BIG_MAX = 2n ** 127n - 1n;
// BIG_DECIMAL takes |value| <= 2^127 / 10^18, that is |value| * 10^18 <= 2^127.
const BIG_DECIMAL_LIMIT = 2n ** 127n;
const DOUBLE_MAX_DIGITS = 17976931348623157n; // 1.7976931348623157e308, as 17 digits

function inDoubleRange(d: Decimal): boolean {
  if (d.digits === 0n) return true;
  const top = d.length + d.exponent - 1; // power of ten of the first digit
  if (top > 308) return false;
  if (top < 308) return true;
  return d.digits * pow10(17 - d.length) <= DOUBLE_MAX_DIGITS;
}

const NUMBER_TYPES: Record<string, { test: (d: Decimal) => boolean; problem: string }> = {
  INTEGER: {
    test: (d) => boundedInteger(d, INT_MIN, INT_MAX),
    problem: `INTEGER takes whole numbers from ${INT_MIN} to ${INT_MAX}.`,
  },
  LONG: {
    test: (d) => boundedInteger(d, LONG_MIN, LONG_MAX),
    problem: `LONG takes whole numbers from ${LONG_MIN} to ${LONG_MAX}.`,
  },
  BIG_INTEGER: {
    test: (d) => boundedInteger(d, BIG_MIN, BIG_MAX),
    problem: `BIG_INTEGER takes whole numbers from ${BIG_MIN} to ${BIG_MAX}.`,
  },
  UNBOUND_INTEGER: { test: isWhole, problem: 'UNBOUND_INTEGER takes whole numbers of any size.' },
  DOUBLE: {
    test: (d) => d.length <= 15 && (d.exponent >= 0 || -d.exponent <= 292) && inDoubleRange(d),
    problem: 'DOUBLE takes numbers of at most 15 significant digits, up to 1.7976931348623157e308.',
  },
  BIG_DECIMAL: {
    test: (d) => withinMagnitude(d, 18, BIG_DECIMAL_LIMIT),
    problem: 'BIG_DECIMAL takes numbers up to 170141183460469231731.687303715884105728 in size.',
  },
  UNBOUND_DECIMAL: { test: () => true, problem: 'UNBOUND_DECIMAL takes any number.' },
};

function isDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

const DATE_PART = '(\\d{4})-(\\d{2})-(\\d{2})';
const TIME_PART = '(\\d{2}):(\\d{2})(?::(\\d{2})(?:\\.\\d+)?)?';
const DATE = new RegExp(`^${DATE_PART}$`);
const DATE_TIME = new RegExp(`^${DATE_PART}T${TIME_PART}$`);
const ZONED = new RegExp(`^${DATE_PART}T${TIME_PART}(?:Z|[+-](\\d{2}):(\\d{2}))$`);
const TIME = new RegExp(`^${TIME_PART}$`);

const validDate = (m: RegExpExecArray): boolean => isDate(Number(m[1]), Number(m[2]), Number(m[3]));
const validTime = (hour: string, minute: string, second: string | undefined): boolean =>
  Number(hour) <= 23 && Number(minute) <= 59 && (second === undefined || Number(second) <= 59);

const TEMPORAL: Record<string, { test: (text: string) => boolean; problem: string }> = {
  LOCAL_DATE: {
    test: (t) => {
      const m = DATE.exec(t);
      return m !== null && validDate(m);
    },
    problem: 'LOCAL_DATE takes a date such as 2024-02-29.',
  },
  LOCAL_DATE_TIME: {
    test: (t) => {
      const m = DATE_TIME.exec(t);
      return m !== null && validDate(m) && validTime(m[4], m[5], m[6]);
    },
    problem: 'LOCAL_DATE_TIME takes a date and time without zone, such as 2024-01-02T10:00:00.',
  },
  ZONED_DATE_TIME: {
    test: (t) => {
      const m = ZONED.exec(t);
      if (m === null || !validDate(m) || !validTime(m[4], m[5], m[6])) return false;
      return m[7] === undefined || (Number(m[7]) <= 23 && Number(m[8]) <= 59);
    },
    problem:
      'ZONED_DATE_TIME takes a date and time with zone, such as 2024-01-02T10:00:00Z or 2024-01-02T10:00:00+01:00.',
  },
  LOCAL_TIME: {
    test: (t) => {
      const m = TIME.exec(t);
      return m !== null && validTime(m[1], m[2], m[3]);
    },
    problem: 'LOCAL_TIME takes a time such as 10:15:00.',
  },
  YEAR: { test: (t) => /^\d{4}$/.test(t), problem: 'YEAR takes four digits, such as 2024.' },
  YEAR_MONTH: {
    test: (t) => {
      const m = /^(\d{4})-(\d{2})$/.exec(t);
      return m !== null && Number(m[2]) >= 1 && Number(m[2]) <= 12;
    },
    problem: 'YEAR_MONTH takes a year and month such as 2024-01.',
  },
};

/** The text must be exactly right: no trimming here. */
function admits(text: string, type: string): Checked {
  const number = NUMBER_TYPES[type];
  if (number) {
    if (text === '') return { problem: 'A number is needed here.' };
    const d = readDecimal(text);
    if (d && number.test(d)) return { value: new ExactNumber(text) };
    return { problem: number.problem };
  }
  const temporal = TEMPORAL[type];
  if (temporal) return temporal.test(text) ? { value: text } : { problem: temporal.problem };
  if (type === 'BOOLEAN') {
    if (text === 'true') return { value: true };
    if (text === 'false') return { value: false };
    return { problem: 'BOOLEAN takes true or false.' };
  }
  return { value: text };
}

/** Checks what was typed against a type. Strings are typed without quotes. Whitespace is trimmed except for STRING and types not known here, which take the text as it is. */
export function checkInput(text: string, type: string): Checked {
  if (!(type in NUMBER_TYPES) && !(type in TEMPORAL) && type !== 'BOOLEAN') return { value: text }; // STRING, or unknown
  return admits(text.trim(), type);
}

/** Which of the node's choices the value has now, by the same tests as `checkInput`. */
export function typeOf(value: Json, node: ModelNode): string | undefined {
  const declared = choices(node);
  switch (kindOf(value)) {
    case 'number': {
      const text = value instanceof ExactNumber ? value.text : Number.isFinite(value) ? JSON.stringify(value) : '';
      return declared.find((t) => t in NUMBER_TYPES && 'value' in admits(text, t));
    }
    case 'string': {
      const text = value as string;
      const temporal = declared.find((t) => t in TEMPORAL && TEMPORAL[t].test(text));
      if (temporal) return temporal;
      return declared.includes('STRING') ? 'STRING' : undefined;
    }
    case 'boolean':
      return declared.includes('BOOLEAN') ? 'BOOLEAN' : undefined;
    case 'object':
      return declared.includes('OBJECT') ? 'OBJECT' : undefined;
    case 'list':
      return declared.includes('ARRAY') ? 'ARRAY' : undefined;
    default:
      return declared.includes('NULL') ? 'NULL' : undefined;
  }
}

