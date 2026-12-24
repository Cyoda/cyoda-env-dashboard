import { describe, expect, it } from 'vitest';
import { parseExact } from '../../../api/exactJson';
import { emptyOf, removeAt, setAt } from './draft';
import { hasOwn, type Json } from './json';

const parse = (text: string) => parseExact(text) as Json;

describe('setAt', () => {
  it('sets a field and leaves the input alone', () => {
    const data = parse('{"a":{"b":1},"c":[1,2]}');
    const before = JSON.stringify(data);
    const next = setAt(data, ['a', 'b'], 'x') as { a: { b: Json }; c: Json };
    expect(next.a.b).toBe('x');
    expect(JSON.stringify(data)).toBe(before);
    expect(next).not.toBe(data);
    expect(next.c).toBe((data as { c: Json }).c);
  });
  it('replaces the root with an empty path', () => {
    expect(setAt({ a: 1 }, [], 'x')).toBe('x');
  });
  it('sets a list element', () => {
    const data = parse('{"l":[1,2,3]}');
    const next = setAt(data, ['l', 1], 'x') as { l: Json[] };
    expect(next.l).toEqual([parse('1'), 'x', parse('3')]);
    expect((data as { l: Json[] }).l[1]).toEqual(parse('2'));
  });
  it('adds a new field and keeps the order', () => {
    const next = setAt({ a: 1, b: 2 } as Json, ['c'], 3);
    expect(Object.keys(next as object)).toEqual(['a', 'b', 'c']);
  });
  it('creates missing parent objects', () => {
    const data = { a: 1 } as Json;
    expect(setAt(data, ['x', 'y', 'z'], 'v')).toEqual({ a: 1, x: { y: { z: 'v' } } });
    expect(data).toEqual({ a: 1 });
    expect(setAt({ l: [{}] } as Json, ['l', 0, 'p', 'q'], true)).toEqual({ l: [{ p: { q: true } }] });
  });
  it('throws for list positions that do not exist', () => {
    expect(() => setAt({ l: [1] } as Json, ['l', 1], 'x')).toThrow(/^Cannot change \$\.l\[1\]: /);
    expect(() => setAt({ l: [1] } as Json, ['l', -1], 'x')).toThrow(/^Cannot change \$\.l\[-1\]: /);
    expect(() => setAt({} as Json, ['l', 0], 'x')).toThrow(/^Cannot change \$\.l\[0\]: /);
    expect(() => setAt({} as Json, ['l', 0, 'a'], 'x')).toThrow(/^Cannot change \$\.l\[0\]: /);
  });
  it('throws when a step does not fit what is there', () => {
    expect(() => setAt({ a: 'text' } as Json, ['a', 'b'], 1)).toThrow(/^Cannot change \$\.a\.b: /);
    expect(() => setAt({ a: [] } as Json, ['a', 'b'], 1)).toThrow(/^Cannot change \$\.a\.b: /);
    expect(() => setAt({ a: {} } as Json, ['a', 0], 1)).toThrow(/^Cannot change \$\.a\[0\]: /);
  });
  it('keeps __proto__ as a plain own field', () => {
    const next = setAt({} as Json, ['__proto__', 'x'], 1) as Record<string, Json>;
    expect(hasOwn(next, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(next)).toBe(Object.prototype);
    expect(Object.keys(next)).toEqual(['__proto__']);
    expect(JSON.stringify(next)).toBe('{"__proto__":{"x":1}}');
    expect(({} as { x?: number }).x).toBeUndefined();
    const again = setAt(next, ['__proto__', 'y'], 2);
    expect(JSON.stringify(again)).toBe('{"__proto__":{"x":1,"y":2}}');
    const top = setAt({ a: 1 } as Json, ['constructor'], 5) as Record<string, Json>;
    expect(hasOwn(top, 'constructor')).toBe(true);
  });
});

describe('removeAt', () => {
  it('removes a field and copies', () => {
    const data = parse('{"a":{"b":1,"c":2},"d":3}');
    const before = JSON.stringify(data);
    const next = removeAt(data, ['a', 'b']);
    expect(JSON.stringify(next)).toBe('{"a":{"c":2},"d":3}');
    expect(JSON.stringify(data)).toBe(before);
  });
  it('is a no-op for a missing field', () => {
    const data = { a: { b: 1 } } as Json;
    expect(removeAt(data, ['a', 'x'])).toBe(data);
    expect(removeAt(data, ['x', 'y'])).toBe(data);
    expect(removeAt(data, ['a', 'b', 'c'])).toBe(data);
    expect(removeAt(data, ['toString'])).toBe(data);
  });
  it('throws for a list element and for the root', () => {
    expect(() => removeAt({ l: [1, 2] } as Json, ['l', 0])).toThrow('Cannot remove $.l[0]: list elements are removed in the JSON editor');
    expect(() => removeAt({ a: 1 } as Json, [])).toThrow('Cannot remove the whole entity');
  });
  it('removes a field inside a list element', () => {
    expect(removeAt({ l: [{ a: 1, b: 2 }] } as Json, ['l', 0, 'a'])).toEqual({ l: [{ b: 2 }] });
  });
  it('removes __proto__ as a field', () => {
    const data = setAt({ k: 1 } as Json, ['__proto__'], 1);
    expect(JSON.stringify(removeAt(data, ['__proto__']))).toBe('{"k":1}');
  });
});

describe('emptyOf', () => {
  it('gives empty containers', () => {
    expect(emptyOf('OBJECT')).toEqual({});
    expect(emptyOf('ARRAY')).toEqual([]);
    expect(emptyOf('ARRAY')).not.toBe(emptyOf('ARRAY'));
  });
  it('throws for other types', () => {
    expect(() => emptyOf('STRING')).toThrow('There is no empty value of STRING');
  });
});
