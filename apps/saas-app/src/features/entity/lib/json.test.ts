import { describe, expect, it } from 'vitest';
import { parseExact } from '../../../api/exactJson';
import { formatJson, getAt, kindOf, sameValue, showValue, type Json } from './json';

const parse = (text: string) => parseExact(text) as Json;

describe('kindOf', () => {
  it('names every kind, long and plain numbers alike', () => {
    expect(['null', 'true', '"a"', '5', '1.0', '[]', '{}'].map((t) => kindOf(parse(t)))).toEqual([
      'null', 'boolean', 'string', 'number', 'number', 'list', 'object',
    ]);
    expect(kindOf(parse('12345678901234567890'))).toBe('number');
  });
});

describe('sameValue', () => {
  it('compares numbers by their text', () => {
    expect(sameValue(parse('1.0'), parse('1'))).toBe(false);
    expect(sameValue(parse('1'), parse('1'))).toBe(true);
    expect(sameValue(parse('12345678901234567890'), parse('12345678901234567891'))).toBe(false);
    expect(sameValue(parse('12345678901234567890'), parse('12345678901234567890'))).toBe(true);
  });
  it('ignores the order of fields', () => {
    expect(sameValue(parse('{"a":1,"b":2}'), parse('{"b":2,"a":1}'))).toBe(true);
    expect(sameValue(parse('{"a":1}'), parse('{"a":1,"b":2}'))).toBe(false);
    expect(sameValue(parse('{"a":1,"b":2}'), parse('{"a":1,"c":2}'))).toBe(false);
  });
  it('compares lists by position', () => {
    expect(sameValue(parse('[1,2]'), parse('[1,2]'))).toBe(true);
    expect(sameValue(parse('[1,2]'), parse('[2,1]'))).toBe(false);
    expect(sameValue(parse('[1]'), parse('[1,2]'))).toBe(false);
  });
  it('tells kinds apart', () => {
    expect(sameValue(parse('null'), parse('"null"'))).toBe(false);
    expect(sameValue(parse('5'), parse('"5"'))).toBe(false);
    expect(sameValue(parse('[]'), parse('{}'))).toBe(false);
  });
  it('treats odd field names like any other', () => {
    expect(sameValue(parse('{"__proto__":1}'), parse('{"__proto__":1}'))).toBe(true);
    expect(sameValue(parse('{"__proto__":1}'), parse('{"__proto__":2}'))).toBe(false);
    expect(sameValue(parse('{"toString":1}'), parse('{"constructor":1}'))).toBe(false);
  });
});

describe('showValue', () => {
  it('writes one value as JSON text', () => {
    const texts = ['""', '" "', '"null"', '"5"', 'null', '5'];
    expect(texts.map((t) => showValue(parse(t)))).toEqual(texts);
  });
  it('keeps the digits of numbers', () => {
    expect(showValue(parse('1.0'))).toBe('1.0');
    expect(showValue(parse('12345678901234567890'))).toBe('12345678901234567890');
  });
});

describe('formatJson', () => {
  it('indents by two spaces and sorts fields', () => {
    expect(formatJson(parse('{"b":[1,{"y":1,"x":2}],"a":"s"}'))).toBe(
      '{\n  "a": "s",\n  "b": [\n    1,\n    {\n      "x": 2,\n      "y": 1\n    }\n  ]\n}',
    );
  });
  it('sorts by code unit', () => {
    expect(formatJson(parse('{"a":1,"B":2}'))).toBe('{\n  "B": 2,\n  "a": 1\n}');
  });
  it('keeps list order, empty containers and number digits', () => {
    expect(formatJson(parse('{"l":[3,1,2],"e":[],"o":{}}'))).toBe(
      '{\n  "e": [],\n  "l": [\n    3,\n    1,\n    2\n  ],\n  "o": {}\n}',
    );
    expect(formatJson(parse('[1.0,12345678901234567890]'))).toBe('[\n  1.0,\n  12345678901234567890\n]');
  });
  it('writes a scalar as it is', () => {
    expect(formatJson(parse('"a"'))).toBe('"a"');
  });
  it('keeps a field named __proto__', () => {
    expect(formatJson(parse('{"__proto__":1}'))).toBe('{\n  "__proto__": 1\n}');
  });
});

describe('getAt', () => {
  it('reads along a path', () => {
    const v = parse('{"legs":[{"mode":"air"}]}');
    expect(getAt(v, [])).toBe(v);
    expect(getAt(v, ['legs', 0, 'mode'])).toBe('air');
  });
  it('gives undefined for what is not there', () => {
    const v = parse('{"legs":[1],"s":"x"}');
    expect(getAt(v, ['legs', 1])).toBeUndefined();
    expect(getAt(v, ['legs', -1])).toBeUndefined();
    expect(getAt(v, ['nope'])).toBeUndefined();
    expect(getAt(v, ['s', 0])).toBeUndefined();
    expect(getAt(v, ['s', 'length'])).toBeUndefined();
    expect(getAt(v, ['legs', 'length'])).toBeUndefined();
    expect(getAt(parse('null'), ['a'])).toBeUndefined();
  });
  it('reads fields with odd names as own fields only', () => {
    expect(getAt(parse('{"__proto__":{"constructor":1}}'), ['__proto__', 'constructor'])).toBe(1);
    expect(getAt({}, ['toString'])).toBeUndefined();
    expect(getAt({}, ['__proto__'])).toBeUndefined();
    expect(getAt([], ['constructor'])).toBeUndefined();
  });
});
