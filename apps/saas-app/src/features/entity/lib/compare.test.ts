import { describe, expect, it } from 'vitest';
import { parseExact } from '../../../api/exactJson';
import { changesOf, compare } from './compare';
import type { Json } from './json';
import { formatPath } from './path';

const parse = (text: string) => parseExact(text) as Json;
const diff = (a: string, b: string) => compare(parse(a), parse(b));
const changes = (a: string, b: string) => changesOf(diff(a, b)).map((c) => `${c.kind} ${formatPath(c.path)}`);

describe('compare', () => {
  it('passes the cases of the plan', () => {
    expect(changes('{"n":1}', '{"n":1.0}')).toEqual(['changed $.n']);
    expect(changes('{}', '{"n":null}')).toEqual(['added $.n']);
    expect(changes('{"o":{"a":1}}', '{"o":5}')).toEqual(['changed $.o']);
    // one element in front is one addition
    expect(changes('{"l":[{"a":1},{"a":2}]}', '{"l":[{"a":0},{"a":1},{"a":2}]}')).toEqual(['added $.l[0]']);
    // an element that was edited stays the same element, also when another is inserted before it
    expect(changes('{"l":[{"a":1,"b":1,"c":1}]}', '{"l":[{"a":9,"b":9,"c":9},{"a":1,"b":1,"c":2}]}')).toEqual([
      'added $.l[0]',
      'changed $.l[1].c',
    ]);
    expect(changes('{"l":[1,2,3]}', '{"l":[1,3]}')).toEqual(['removed $.l[1]']);
    expect(changes('{"l":[1,2]}', '{"l":[1,5]}')).toEqual(['changed $.l[1]']);
    expect(changes('{}', '{"__proto__":1}')).toEqual(['added $.__proto__']);
  });

  it('finds nothing between equal values, whatever the order of fields', () => {
    expect(changes('{"a":1,"b":[1,{"c":2,"d":3}]}', '{"b":[1,{"d":3,"c":2}],"a":1}')).toEqual([]);
    const node = diff('{"a":1}', '{"a":1}');
    expect(node.state).toBe('same');
    expect(node.inside).toBe(0);
  });

  it('reports a change of kind as one change with both whole values', () => {
    const [change] = changesOf(diff('{"o":{"a":1,"b":2}}', '{"o":5}'));
    expect(change).toMatchObject({ kind: 'changed', path: ['o'] });
    expect(change.before).toEqual({ a: 1, b: 2 });
    expect(change.after).toBe(5);
    expect(changes('{"x":[1]}', '{"x":{"a":1}}')).toEqual(['changed $.x']);
    expect(changes('{"x":null}', '{"x":{"a":1}}')).toEqual(['changed $.x']);
    expect(changes('{"x":"1"}', '{"x":1}')).toEqual(['changed $.x']);
    const node = diff('{"x":[1]}', '{"x":{"a":1}}').fields!.get('x')!;
    expect(node.state).toBe('changed');
    expect(node.inside).toBe(0);
    expect(node.fields).toBeUndefined();
    expect(node.elements).toBeUndefined();
  });

  it('compares the root too', () => {
    expect(changes('1', '2')).toEqual(['changed $']);
    expect(changes('[1]', '{}')).toEqual(['changed $']);
    expect(changes('null', 'null')).toEqual([]);
  });

  it('counts an added or removed object or list as one change', () => {
    expect(changes('{}', '{"o":{"a":1,"b":{"c":2}}}')).toEqual(['added $.o']);
    expect(changes('{"l":[1,2,3]}', '{}')).toEqual(['removed $.l']);
    const root = diff('{"p":1}', '{"o":{"a":1,"b":2},"p":1}');
    expect(root.inside).toBe(1);
    const added = root.fields!.get('o')!;
    expect(added).toMatchObject({ state: 'added', inside: 0 });
    expect(added.after).toEqual({ a: 1, b: 2 });
    expect(added.before).toBeUndefined();
  });

  it('counts the changes inside each node', () => {
    const root = diff('{"o":{"a":1,"b":2,"c":{"d":1}},"p":1}', '{"o":{"a":2,"b":3,"c":{"d":2}},"p":2}');
    expect(root.state).toBe('same');
    expect(root.inside).toBe(4);
    const o = root.fields!.get('o')!;
    expect(o).toMatchObject({ state: 'same', inside: 3 });
    expect(o.fields!.get('a')).toMatchObject({ state: 'changed', inside: 0 });
    expect(o.fields!.get('c')).toMatchObject({ state: 'same', inside: 1 });
    expect(root.fields!.get('p')).toMatchObject({ state: 'changed', inside: 0 });
  });

  it('keeps the fields sorted by name', () => {
    const root = diff('{"b":1,"c":1}', '{"c":2,"a":1,"b":1}');
    expect([...root.fields!.keys()]).toEqual(['a', 'b', 'c']);
  });

  it('gives the changes depth first, fields by name', () => {
    expect(changes('{"b":1,"a":{"d":1,"c":1}}', '{"b":2,"a":{"d":2,"c":2}}')).toEqual([
      'changed $.a.c',
      'changed $.a.d',
      'changed $.b',
    ]);
  });

  it('lists every element of both sides, removed ones where they stood', () => {
    const list = diff('{"l":[1,2,3]}', '{"l":[1,3]}').fields!.get('l')!;
    expect(list.elements!.map((e) => [e.before, e.after, e.node.state])).toEqual([
      [0, 0, 'same'],
      [1, undefined, 'removed'],
      [2, 1, 'same'],
    ]);
    expect(list.inside).toBe(1);
    const other = diff('[1,2,3,4]', '[0,1,4,5]');
    expect(other.elements!.map((e) => [e.before, e.after, e.node.state])).toEqual([
      [undefined, 0, 'added'],
      [0, 1, 'same'],
      [1, undefined, 'removed'],
      [2, undefined, 'removed'],
      [3, 2, 'same'],
      [undefined, 3, 'added'],
    ]);
  });

  it('gives a removed element its path in before and an added one its path in after', () => {
    const all = changesOf(diff('{"l":[1,2,3]}', '{"l":[0,1,3]}'));
    expect(all.map((c) => `${c.kind} ${formatPath(c.path)}`)).toEqual(['added $.l[0]', 'removed $.l[1]']);
    expect(all[0].after).toBe(0);
    expect(all[1].before).toBe(2);
    expect(all[1].beforePath).toBeUndefined();
  });

  it('uses the path in after inside a moved element and says where it was', () => {
    const all = changesOf(diff('{"l":[{"a":1,"b":1,"c":1,"d":1}]}', '{"l":[{"x":0},{"a":1,"b":1,"c":2}]}'));
    expect(all.map((c) => `${c.kind} ${formatPath(c.path)}`)).toEqual([
      'added $.l[0]',
      'changed $.l[1].c',
      'removed $.l[0].d',
    ]);
    expect(formatPath(all[1].beforePath!)).toBe('$.l[0].c');
    expect(all[1]).toMatchObject({ before: 1, after: 2 });
    // no beforePath when the element did not move
    expect(changesOf(diff('[{"a":1}]', '[{"a":2}]'))[0].beforePath).toBeUndefined();
  });

  it('matches equal elements by content, whatever the order of their fields', () => {
    expect(changes('{"l":[{"a":1,"b":2}]}', '{"l":[0,{"b":2,"a":1}]}')).toEqual(['added $.l[0]']);
    const list = diff('[{"a":1,"b":2}]', '[0,{"b":2,"a":1}]');
    expect(list.elements!.map((e) => [e.before, e.after])).toEqual([
      [undefined, 0],
      [0, 1],
    ]);
  });

  it('pairs an element from half its leaves equal, not below', () => {
    expect(changes('[{"a":1,"b":1}]', '[{"z":0},{"a":1,"b":2}]')).toEqual(['added $[0]', 'changed $[1].b']);
    // one of three leaf paths (a, b, c) is equal: not the same element
    expect(changes('[{"a":1,"b":1}]', '[{"z":0},{"a":1,"c":1}]')).toEqual([
      'removed $[0]',
      'added $[0]',
      'added $[1]',
    ]);
    // simple values compare by their text: 1 and 1.0 are not equal
    expect(changes('[1]', '[5,1.0]')).toEqual(['removed $[0]', 'added $[0]', 'added $[1]']);
    expect(changes('[{"a":1,"b":1}]', '[{"z":0},{"a":1.0,"b":1}]')).toEqual(['added $[0]', 'changed $[1].a']);
  });

  it('pairs elements in order when both sides of a gap have as many', () => {
    expect(changes('[1,{"a":1},3]', '[1,{"b":2},3]')).toEqual(['removed $[1].a', 'added $[1].b']);
  });

  it('pairs by position when there are too many pairs to look at', () => {
    const list = (n: number, offset: number) => `[${Array.from({ length: n }, (_, i) => `{"id":${i + offset}}`).join(',')}]`;
    // 1,001 × 1,002 pairs: more than 1,000,000
    const big = changes(list(1001, 0), list(1002, 5000));
    expect(big).toHaveLength(1002);
    expect(big[0]).toBe('changed $[0].id');
    expect(big[1001]).toBe('added $[1001]');
    // below the limit the same lists are not paired
    const small = changes(list(10, 0), list(11, 5000));
    expect(small).toHaveLength(21);
    expect(small[0]).toBe('removed $[0]');
  });

  it('treats fields with the names of built-in properties like any others', () => {
    expect(changes('{"__proto__":1}', '{"__proto__":2}')).toEqual(['changed $.__proto__']);
    expect(changes('{"__proto__":{"a":1}}', '{}')).toEqual(['removed $.__proto__']);
    expect(changes('{}', '{"constructor":1,"toString":2,"hasOwnProperty":3}')).toEqual([
      'added $.constructor',
      'added $.hasOwnProperty',
      'added $.toString',
    ]);
    expect(changes('{"constructor":1}', '{"constructor":1}')).toEqual([]);
    expect(changes('[{"__proto__":1,"a":1}]', '[0,{"__proto__":1,"a":2}]')).toEqual(['added $[0]', 'changed $[1].a']);
  });

  it('compares two unrelated lists of 5,000 objects within 2 s', () => {
    const list = (offset: number, letter: string) =>
      `{"l":[${Array.from({ length: 5000 }, (_, i) => `{"id":${i + offset},"v":"${letter.repeat(40)}${i}"}`).join(',')}]}`;
    const before = parse(list(0, 'a'));
    const after = parse(list(5000, 'b'));
    const start = performance.now();
    const all = changesOf(compare(before, after));
    const took = performance.now() - start;
    expect(all).toHaveLength(10000);
    expect(took).toBeLessThan(2000);
  });
});
