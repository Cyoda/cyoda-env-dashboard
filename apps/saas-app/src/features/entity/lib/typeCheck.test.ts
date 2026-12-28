import { describe, expect, it } from 'vitest';
import { ExactNumber } from '../../../api/exactJson';
import type { Json } from './json';
import type { ModelNode } from '../../../api/schema/model';
import { checkInput, typeOf } from './typeCheck';

const fits = (text: string, type: string): boolean => 'value' in checkInput(text, type);
const problem = (text: string, type: string): string => {
  const r = checkInput(text, type);
  if (!('problem' in r)) throw new Error(`${text} fits ${type}`);
  return r.problem;
};
const n = (text: string) => new ExactNumber(text);

describe('checkInput numbers', () => {
  it('INTEGER', () => {
    for (const t of ['5', '5.0', '-2147483648', '2147483647', '1e3', '0', '-0', '5.000', '10e-1', '1E3', '1e+3']) expect(fits(t, 'INTEGER'), t).toBe(true);
    for (const t of ['5.5', '2147483648', '-2147483649', '', '5a', '1e10', '1e999999999']) expect(fits(t, 'INTEGER'), t).toBe(false);
    expect(problem('5.5', 'INTEGER')).toBe('INTEGER takes whole numbers from -2147483648 to 2147483647.');
    expect(problem('', 'INTEGER')).toBe('A number is needed here.');
    expect(problem('   ', 'INTEGER')).toBe('A number is needed here.');
  });
  it('keeps the text as typed', () => {
    expect(checkInput('5.0', 'INTEGER')).toEqual({ value: n('5.0') });
    expect(checkInput('  7 ', 'INTEGER')).toEqual({ value: n('7') });
    expect(checkInput('532.50', 'DOUBLE')).toEqual({ value: n('532.50') });
    const r = checkInput('532.50', 'DOUBLE');
    expect('value' in r && r.value instanceof ExactNumber && r.value.text).toBe('532.50');
  });
  it('LONG', () => {
    expect(fits('9223372036854775807', 'LONG')).toBe(true);
    expect(fits('-9223372036854775808', 'LONG')).toBe(true);
    expect(fits('9223372036854775808', 'LONG')).toBe(false);
    expect(fits('-9223372036854775809', 'LONG')).toBe(false);
    expect(fits('1.5', 'LONG')).toBe(false);
  });
  it('BIG_INTEGER', () => {
    expect(fits('170141183460469231731687303715884105727', 'BIG_INTEGER')).toBe(true);
    expect(fits('170141183460469231731687303715884105728', 'BIG_INTEGER')).toBe(false);
    expect(fits('-170141183460469231731687303715884105728', 'BIG_INTEGER')).toBe(true);
    expect(fits('-170141183460469231731687303715884105729', 'BIG_INTEGER')).toBe(false);
    expect(fits('1.5', 'BIG_INTEGER')).toBe(false);
  });
  it('UNBOUND_INTEGER', () => {
    expect(fits('1'.repeat(50), 'UNBOUND_INTEGER')).toBe(true);
    expect(fits('1e100', 'UNBOUND_INTEGER')).toBe(true);
    expect(fits('1.5', 'UNBOUND_INTEGER')).toBe(false);
    expect(problem('1.5', 'UNBOUND_INTEGER')).toBe('UNBOUND_INTEGER takes whole numbers of any size.');
  });
  it('DOUBLE', () => {
    for (const t of ['1.5', '1000', '123456789012345', '1e3', '-0.25', '9.99999999999999e292', '1e292', '1e-292']) expect(fits(t, 'DOUBLE'), t).toBe(true);
    for (const t of ['9007199254740993', '1e-400', '1e309', '1e293', '1e308', '-1e293', '1.7976931348623157e308', '1234567890123456', '1e-293']) {
      expect(fits(t, 'DOUBLE'), t).toBe(false);
    }
    expect(fits('1.79769313486231e308', 'DOUBLE')).toBe(false);
    expect(fits('1.8e308', 'DOUBLE')).toBe(false);
    expect(problem('abc', 'DOUBLE')).toBe('DOUBLE takes numbers of at most 15 significant digits, up to 9.99999999999999e292.');
  });
  it('BIG_DECIMAL', () => {
    expect(fits('170141183460469231731.687303715884105727', 'BIG_DECIMAL')).toBe(true);
    expect(fits('170141183460469231731.687303715884105728', 'BIG_DECIMAL')).toBe(false);
    expect(fits('-170141183460469231731.687303715884105729', 'BIG_DECIMAL')).toBe(false);
    expect(problem('1e30', 'BIG_DECIMAL')).toBe(
      'BIG_DECIMAL takes numbers from -170141183460469231731.687303715884105728 to 170141183460469231731.687303715884105727.',
    );
    expect(fits('-170141183460469231731.687303715884105728', 'BIG_DECIMAL')).toBe(true);
    expect(fits('170141183460469231732', 'BIG_DECIMAL')).toBe(false);
    expect(fits('1e30', 'BIG_DECIMAL')).toBe(false);
    expect(fits('1e-999999999', 'BIG_DECIMAL')).toBe(true);
    expect(fits('0.000000000000000000000000001', 'BIG_DECIMAL')).toBe(true);
  });
  it('UNBOUND_DECIMAL', () => {
    expect(fits('1e500', 'UNBOUND_DECIMAL')).toBe(true);
    expect(fits('-0.5', 'UNBOUND_DECIMAL')).toBe(true);
    expect(fits('abc', 'UNBOUND_DECIMAL')).toBe(false);
    expect(problem('abc', 'UNBOUND_DECIMAL')).toBe('UNBOUND_DECIMAL takes any number.');
  });
  it('accepts only JSON number text', () => {
    for (const t of ['+5', '.5', '05', '5.', '0x10', '1e', 'NaN', 'Infinity', '1 2']) expect(fits(t, 'UNBOUND_DECIMAL'), t).toBe(false);
    for (const t of ['0', '-1', '0.5', '1E+5', '1e-5']) expect(fits(t, 'UNBOUND_DECIMAL'), t).toBe(true);
  });
});

describe('checkInput other types', () => {
  it('BOOLEAN', () => {
    expect(checkInput('true', 'BOOLEAN')).toEqual({ value: true });
    expect(checkInput(' false ', 'BOOLEAN')).toEqual({ value: false });
    expect(problem('yes', 'BOOLEAN')).toBe('BOOLEAN takes true or false.');
    expect(fits('True', 'BOOLEAN')).toBe(false);
  });
  it('LOCAL_DATE', () => {
    expect(checkInput('2024-02-29', 'LOCAL_DATE')).toEqual({ value: '2024-02-29' });
    expect(fits('2023-02-29', 'LOCAL_DATE')).toBe(false);
    expect(fits('2024-02', 'LOCAL_DATE')).toBe(false);
    expect(fits('1900-02-29', 'LOCAL_DATE')).toBe(false);
    expect(fits('2000-02-29', 'LOCAL_DATE')).toBe(true);
    expect(fits('2024-04-31', 'LOCAL_DATE')).toBe(false);
    expect(fits('2024-13-01', 'LOCAL_DATE')).toBe(false);
    expect(fits('2024-00-10', 'LOCAL_DATE')).toBe(false);
    expect(problem('2023-02-29', 'LOCAL_DATE')).toBe('LOCAL_DATE takes a date such as 2024-02-29.');
  });
  it('LOCAL_DATE_TIME', () => {
    expect(checkInput('2024-01-02T10:00:00', 'LOCAL_DATE_TIME')).toEqual({ value: '2024-01-02T10:00:00' });
    expect(fits('2024-01-02T10:00', 'LOCAL_DATE_TIME')).toBe(true);
    expect(fits('2024-01-02T10:00:00.123456', 'LOCAL_DATE_TIME')).toBe(true);
    expect(fits('2024-01-02T10:00:00Z', 'LOCAL_DATE_TIME')).toBe(false);
    expect(fits('2024-01-02T10:00:00+01:00', 'LOCAL_DATE_TIME')).toBe(false);
    expect(fits('2024-01-02T24:00:00', 'LOCAL_DATE_TIME')).toBe(false);
    expect(fits('2024-01-02', 'LOCAL_DATE_TIME')).toBe(false);
    expect(problem('x', 'LOCAL_DATE_TIME')).toBe('LOCAL_DATE_TIME takes a date and time without zone, such as 2024-01-02T10:00:00.');
  });
  it('ZONED_DATE_TIME', () => {
    expect(fits('2024-01-02T10:00:00Z', 'ZONED_DATE_TIME')).toBe(true);
    expect(fits('2024-01-02T10:00:00+01:00', 'ZONED_DATE_TIME')).toBe(true);
    expect(fits('2024-01-02T10:00:00.5-05:30', 'ZONED_DATE_TIME')).toBe(true);
    expect(fits('2024-01-02T10:00:00', 'ZONED_DATE_TIME')).toBe(false);
    expect(fits('2024-01-02T10:00:00+0100', 'ZONED_DATE_TIME')).toBe(false);
    expect(fits('2023-02-29T10:00:00Z', 'ZONED_DATE_TIME')).toBe(false);
    expect(fits('2024-01-02T10:00:00+14:00', 'ZONED_DATE_TIME')).toBe(true);
    expect(fits('2024-01-02T10:00:00-00:00', 'ZONED_DATE_TIME')).toBe(true);
    expect(fits('2024-01-02T10:00:00+24:00', 'ZONED_DATE_TIME')).toBe(false);
    expect(fits('2024-01-02T10:00:00+01:60', 'ZONED_DATE_TIME')).toBe(false);
    expect(problem('x', 'ZONED_DATE_TIME')).toBe('ZONED_DATE_TIME takes a date and time with zone, such as 2024-01-02T10:00:00Z or 2024-01-02T10:00:00+01:00.');
  });
  it('LOCAL_TIME, YEAR, YEAR_MONTH', () => {
    expect(fits('10:15:00', 'LOCAL_TIME')).toBe(true);
    expect(fits('10:15', 'LOCAL_TIME')).toBe(true);
    expect(fits('10:15:00.250', 'LOCAL_TIME')).toBe(true);
    expect(fits('25:00', 'LOCAL_TIME')).toBe(false);
    expect(fits('10:60', 'LOCAL_TIME')).toBe(false);
    expect(fits('10', 'LOCAL_TIME')).toBe(false);
    expect(problem('25:00', 'LOCAL_TIME')).toBe('LOCAL_TIME takes a time such as 10:15:00.');
    expect(checkInput('2024', 'YEAR')).toEqual({ value: '2024' });
    expect(fits('24', 'YEAR')).toBe(false);
    expect(problem('24', 'YEAR')).toBe('YEAR takes four digits, such as 2024.');
    expect(checkInput('2024-01', 'YEAR_MONTH')).toEqual({ value: '2024-01' });
    expect(fits('2024-13', 'YEAR_MONTH')).toBe(false);
    expect(fits('2024-00', 'YEAR_MONTH')).toBe(false);
    expect(problem('2024-13', 'YEAR_MONTH')).toBe('YEAR_MONTH takes a year and month such as 2024-01.');
  });
  it('trims for every type but STRING', () => {
    expect(checkInput(' 2024-02-29 ', 'LOCAL_DATE')).toEqual({ value: '2024-02-29' });
    expect(checkInput('  hi ', 'STRING')).toEqual({ value: '  hi ' });
  });
  it('STRING takes everything', () => {
    expect(checkInput('', 'STRING')).toEqual({ value: '' });
    expect(checkInput('5', 'STRING')).toEqual({ value: '5' });
    expect(checkInput('null', 'STRING')).toEqual({ value: 'null' });
    expect(checkInput('"quoted"', 'STRING')).toEqual({ value: '"quoted"' });
  });
  it('a type outside the table takes the text as it is', () => {
    expect(checkInput(' x ', 'UUID')).toEqual({ value: ' x ' });
    expect(checkInput('', 'CHAR')).toEqual({ value: '' });
  });
});

describe('typeOf', () => {
  const node = (types: string[], extra: Partial<ModelNode> = {}): ModelNode => ({ types, ...extra });
  it('takes the first declared numeric type that admits a number', () => {
    expect(typeOf(n('5'), node(['DOUBLE', 'INTEGER']))).toBe('DOUBLE');
    expect(typeOf(n('5'), node(['INTEGER', 'DOUBLE']))).toBe('INTEGER');
    expect(typeOf(n('5.5'), node(['INTEGER', 'DOUBLE']))).toBe('DOUBLE');
    expect(typeOf(n('9007199254740993'), node(['DOUBLE', 'LONG']))).toBe('LONG');
    expect(typeOf(n('9007199254740993.5'), node(['DOUBLE', 'LONG']))).toBeUndefined();
    expect(typeOf(5, node(['INTEGER']))).toBe('INTEGER');
    expect(typeOf(1.5, node(['INTEGER', 'DOUBLE']))).toBe('DOUBLE');
    expect(typeOf(5, node(['STRING']))).toBeUndefined();
  });
  it('knows strings', () => {
    expect(typeOf('2024-02-29', node(['STRING', 'LOCAL_DATE']))).toBe('LOCAL_DATE');
    expect(typeOf('2024-02-29', node(['STRING']))).toBe('STRING');
    expect(typeOf('2024-02-29', node(['LOCAL_DATE_TIME']))).toBeUndefined();
    expect(typeOf('hello', node(['LOCAL_DATE', 'STRING']))).toBe('STRING');
    expect(typeOf('2024-02-29 ', node(['LOCAL_DATE']))).toBeUndefined();
    expect(typeOf('2024', node(['ZONED_DATE_TIME', 'STRING']))).toBe('STRING');
    expect(typeOf('', node(['LOCAL_DATE']))).toBeUndefined();
  });
  it('knows the other kinds', () => {
    expect(typeOf(true, node(['BOOLEAN']))).toBe('BOOLEAN');
    expect(typeOf(true, node(['STRING']))).toBeUndefined();
    expect(typeOf({}, node([], { fields: new Map() }))).toBe('OBJECT');
    expect(typeOf({}, node(['STRING']))).toBeUndefined();
    expect(typeOf([] as Json, node([], { element: node(['STRING']) }))).toBe('ARRAY');
    expect(typeOf([] as Json, node(['STRING']))).toBeUndefined();
    expect(typeOf(null, node(['NULL']))).toBe('NULL');
    expect(typeOf(null, node(['STRING']))).toBeUndefined();
  });
});
