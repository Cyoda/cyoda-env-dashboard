import { describe, expect, it } from 'vitest';
import { formatPath, isInside, parsePath, searchPath } from './path';

describe('formatPath and parsePath', () => {
  it('writes paths', () => {
    expect(formatPath(['legs', 0, 'mode'])).toBe('$.legs[0].mode');
    expect(formatPath([])).toBe('$');
    expect(formatPath(['a b', 'x'])).toBe('$["a b"].x');
    expect(formatPath(['1x', 'a-b'])).toBe('$.1x.a-b');
    expect(formatPath(['a"b\\'])).toBe('$["a\\"b\\\\"]');
  });
  it('reads back what it wrote', () => {
    const paths = [[], ['legs', 0, 'mode'], ['a b', 'x'], ['a-b', '1x'], [''], ['a"b\\', 3, 'é'], ['__proto__', 'constructor'], [0, 12]];
    for (const p of paths) expect(parsePath(formatPath(p))).toEqual(p);
  });
  it('rejects text it cannot read', () => {
    for (const t of ['', 'a.b', '.a', '$.', '$..a', '$.a.', '$[0', '$["a"', '$["a]', '$[*]', '$[-1]', '$[1.5]', '$[01]', '$[]', '$.a b', '$[x]', '$["a"]x', '$[1e3]', '$["\\q"]'])
      expect(parsePath(t), t).toBeUndefined();
  });
});

describe('isInside', () => {
  it('is true for the parent and what lies below it', () => {
    expect(isInside(['a', 0], ['a'])).toBe(true);
    expect(isInside(['a'], ['a'])).toBe(true);
    expect(isInside(['a'], [])).toBe(true);
    expect(isInside(['a'], ['a', 0])).toBe(false);
    expect(isInside(['b', 0], ['a'])).toBe(false);
    expect(isInside(['a', 1], ['a', 0])).toBe(false);
  });
});

describe('searchPath', () => {
  it('turns list positions into [*] or keeps them', () => {
    expect(searchPath(['legs', 0, 'mode'], 'any')).toBe('$.legs[*].mode');
    expect(searchPath(['legs', 0, 'mode'], 'position')).toBe('$.legs[0].mode');
  });
  it('gives undefined where cyoda-go cannot search', () => {
    expect(searchPath(['a b'], 'any')).toBeUndefined(); // cyoda-go: A-Z a-z 0-9 _ - only
    expect(searchPath(['a', 'é'], 'position')).toBeUndefined();
    expect(searchPath([], 'any')).toBeUndefined();
  });
  it('allows names with - and leading digits', () => {
    expect(searchPath(['a-b', '1x', '__proto__'], 'any')).toBe('$.a-b.1x.__proto__');
  });
});
