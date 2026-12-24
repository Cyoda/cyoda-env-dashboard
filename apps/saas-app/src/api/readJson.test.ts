import { describe, expect, it } from 'vitest';
import { ExactNumber } from './exactJson';
import { readJson } from './readJson';

describe('readJson', () => {
  it('reads an object and keeps every digit', () => {
    const out = readJson('{"a": 12345678901234567890, "b": 1.0, "c": [1, {"d": null}]}');
    expect(out).toHaveProperty('value');
    const value = (out as { value: Record<string, unknown> }).value;
    expect(value.a).toBeInstanceOf(ExactNumber);
    expect(String(value.a)).toBe('12345678901234567890');
    expect(String(value.b)).toBe('1.0');
    expect(value.c).toEqual([1, { d: null }]);
  });

  it('gives the line of a missing comma', () => {
    const out = readJson('{"a": 1\n"b": 2}');
    expect(out).toMatchObject({ line: 2 });
    expect((out as { message: string }).message).toMatch(/^Unexpected .* here/);
    expect((out as { message: string }).message).toContain('Check for a missing comma, quote or bracket just before it.');
    expect((out as { message: string }).message).not.toMatch(/^Line/);
  });

  it('gives the last line when the text ends too early', () => {
    expect(readJson('{"a": 1,\n"b": [1,\n')).toEqual({
      line: 3,
      message: 'The JSON ends too early. A closing bracket or a value is missing.',
    });
    expect(readJson('')).toMatchObject({ line: 1, message: expect.stringContaining('ends too early') });
  });

  it('reports a name used twice at the line of the second', () => {
    expect(readJson('{"a":1,\n"a":2}')).toEqual({ line: 2, message: 'a is there twice in this object' });
  });

  it('compares decoded names', () => {
    expect(readJson('{"a":1,\n"\\u0061":2}')).toEqual({ line: 2, message: 'a is there twice in this object' });
  });

  it('finds a repeated name in a nested object and allows the same name in two objects', () => {
    expect(readJson('{"x":{"a":1},"y":{"a":2}}')).toHaveProperty('value');
    expect(readJson('{"x":[\n{"a":1,"a":2}]}')).toMatchObject({ line: 2 });
  });

  it('keeps __proto__ as a field', () => {
    const out = readJson('{"__proto__": {"x": 1}}') as { value: object };
    expect(Object.keys(out.value)).toEqual(['__proto__']);
  });

  it('wants a JSON object at the top', () => {
    const wanted = { line: 1, message: 'An entity is a JSON object.' };
    expect(readJson('[1, 2]')).toEqual(wanted);
    expect(readJson('5')).toEqual(wanted);
    expect(readJson('"a"')).toEqual(wanted);
    expect(readJson('\n\nnull')).toEqual({ ...wanted, line: 3 });
  });

  it('keeps a number as typed: 532.50 and 1E400', () => {
    const value = (readJson('{"a": 532.50, "b": 1E400}') as { value: Record<string, unknown> }).value;
    expect(String(value.a)).toBe('532.50');
    expect(String(value.b)).toBe('1E400');
  });

  it('counts a space JSON does not allow, such as a no-break space, in its column', () => {
    expect(readJson('{"a":\u00a01}')).toEqual({
      line: 1,
      message: 'Unexpected space here (column 6). Check for a missing comma, quote or bracket just before it.',
    });
  });

  it('reports syntax errors before a repeated name', () => {
    expect(readJson('{"a":1,"a":2,\n"b" 3}')).toMatchObject({ line: 2 });
  });
});
