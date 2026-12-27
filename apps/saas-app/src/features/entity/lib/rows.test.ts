import { describe, expect, it } from 'vitest';
import { parseExact } from '../../../api/exactJson';
import { changesOf, compare } from './compare';
import type { Json } from './json';
import { parseSimpleView } from '../../../api/schema/model';
import { ancestorIds, changedRows, copyText, hasFieldHistory, preview, visibleRows, type Row, type RowsInput } from './rows';

const parse = (text: string) => parseExact(text) as Json;

const model = parseSimpleView({
  model: {
    $: { '#.legs': 'OBJECT', '#.o': 'OBJECT', '.m': 'STRING', '.n': 'INTEGER', '.z': 'STRING' },
    '$.legs[*]': { '#': 'ARRAY_ELEMENT', '.m': 'STRING' },
    '$.o': { '.q': 'INTEGER' },
  },
});

function rows(data: string, more: Partial<RowsInput> = {}): Row[] {
  return visibleRows({ data: parse(data), root: [], open: new Set(), showUnset: false, ...more });
}
const ids = (list: Row[]) => list.map((r) => r.id);
const byId = (list: Row[], id: string) => list.find((r) => r.id === id)!;

describe('visibleRows', () => {
  it('sorts fields by name and keeps elements in their order', () => {
    const list = rows('{"b":1,"a":{"y":1,"x":2},"c":[3,1,2]}', { open: new Set(['$.a', '$.c']) });
    expect(ids(list)).toEqual(['$.a', '$.a.x', '$.a.y', '$.b', '$.c', '$.c[0]', '$.c[1]', '$.c[2]']);
    expect(list.filter((r) => r.parent === '$.c').map((r) => r.value)).toEqual([3, 1, 2]);
    expect(byId(list, '$.a')).toMatchObject({ depth: 0, name: 'a', shape: 'object', open: true, position: 1, siblings: 3 });
    expect(byId(list, '$.a.y')).toMatchObject({ depth: 1, name: 'y', parent: '$.a', shape: 'leaf', position: 2, siblings: 2 });
    expect(byId(list, '$.c[2]')).toMatchObject({ name: 2, path: ['c', 2], position: 3, siblings: 3 });
  });

  it('shows the children of open rows only', () => {
    expect(ids(rows('{"a":{"x":1},"b":[1]}'))).toEqual(['$.a', '$.b']);
    expect(byId(rows('{"a":{"x":1}}'), '$.a').open).toBe(false);
  });

  it('adds an unset field only with showUnset, as set: false', () => {
    expect(ids(rows('{"n":1}', { model }))).toEqual(['$.n']);
    const list = rows('{"n":1}', { model, showUnset: true });
    expect(ids(list)).toEqual(['$.legs', '$.m', '$.n', '$.o', '$.z']);
    expect(byId(list, '$.m')).toMatchObject({ set: false, shape: 'leaf' });
    expect(byId(list, '$.m').value).toBeUndefined();
    expect(byId(list, '$.m').node?.types).toEqual(['STRING']);
    expect(byId(list, '$.o').shape).toBe('object');
    expect(byId(list, '$.n')).toMatchObject({ set: true, value: 1 });
  });

  it('opens an unset object into its unset fields', () => {
    const list = rows('{}', { model, showUnset: true, open: new Set(['$.o']) });
    expect(byId(list, '$.o.q')).toMatchObject({ set: false, depth: 1, parent: '$.o' });
  });

  it('shows null as set, with the value null', () => {
    const row = rows('{"z":null}', { model })[0];
    expect(row).toMatchObject({ id: '$.z', set: true, value: null, shape: 'leaf' });
  });

  it('shows the element structure of an empty list once', () => {
    const open = new Set(['$.legs', '$.legs[*]']);
    const list = rows('{"legs":[]}', { model, showUnset: true, open });
    expect(ids(list).filter((id) => id.startsWith('$.legs'))).toEqual(['$.legs', '$.legs[*]', '$.legs[*].m']);
    expect(byId(list, '$.legs[*]')).toMatchObject({ set: false, shape: 'object', depth: 1 });
    expect(byId(list, '$.legs[*].m')).toMatchObject({ set: false, depth: 2 });
    expect(ids(rows('{"legs":[]}', { model, open }))).toEqual(['$.legs']);
    // A list the entity does not have at all looks the same.
    expect(ids(rows('{}', { model, showUnset: true, open })).filter((id) => id.startsWith('$.legs'))).toEqual([
      '$.legs',
      '$.legs[*]',
      '$.legs[*].m',
    ]);
  });

  it('gives a field the model lacks no node', () => {
    const list = rows('{"n":1,"x":2,"legs":[{"m":"a","w":1}]}', { model, open: new Set(['$.legs', '$.legs[0]']) });
    expect(byId(list, '$.x').node).toBeUndefined();
    expect(byId(list, '$.legs[0].w').node).toBeUndefined();
    expect(byId(list, '$.n').node?.types).toEqual(['INTEGER']);
    expect(byId(list, '$.legs[0].m').node?.types).toEqual(['STRING']);
    expect(byId(list, '$.legs[0]').node?.fields?.has('m')).toBe(true);
  });

  it('keeps the rows in `only` with their parents', () => {
    const open = new Set(['$.a', '$.a.b', '$["x y"]']);
    const data = '{"a":{"b":{"c":1,"d":2},"e":3},"f":4,"x y":[5,6]}';
    const list = rows(data, { open, only: new Set(['$.a.b.c', '$["x y"]']) });
    expect(ids(list)).toEqual(['$.a', '$.a.b', '$.a.b.c', '$["x y"]']);
    expect(byId(list, '$.a.b.c')).toMatchObject({ position: 1, siblings: 1 });
    expect(byId(list, '$.a')).toMatchObject({ position: 1, siblings: 2 });
    // A parent stays even while it is closed.
    expect(ids(rows(data, { only: new Set(['$.a.b.c']) }))).toEqual(['$.a']);
  });

  it('counts the changes inside a closed parent', () => {
    const before = parse('{"a":{"b":1,"c":{"d":1}},"e":1}');
    const data = '{"a":{"b":2,"c":{"d":2},"g":1},"e":1}';
    const diff = compare(before, parse(data));
    const closed = rows(data, { diff });
    expect(byId(closed, '$.a')).toMatchObject({ inside: 3, open: false });
    expect(byId(closed, '$.a').change).toBeUndefined();
    expect(byId(closed, '$.e')).toMatchObject({ inside: 0 });
    expect(byId(closed, '$.e').change).toBeUndefined();
    const open = rows(data, { diff, open: new Set(['$.a']) });
    expect(byId(open, '$.a.b')).toMatchObject({ change: 'changed', other: 1, value: 2 });
    expect(byId(open, '$.a.c')).toMatchObject({ inside: 1 });
    expect(byId(open, '$.a.g')).toMatchObject({ change: 'added', value: 1 });
    expect(byId(open, '$.a.g').other).toBeUndefined();
  });

  it('shows what only the other version has', () => {
    const before = parse('{"x":1,"legs":[{"m":"a"},{"m":"b"},{"m":"c"}]}');
    const data = '{"legs":[{"m":"a"},{"m":"c"}]}';
    const diff = compare(before, parse(data));
    const list = rows(data, { diff, open: new Set(['$.legs', '$.legs[-2]']) });
    expect(ids(list)).toEqual(['$.legs', '$.legs[0]', '$.legs[-2]', '$.legs[-2].m', '$.legs[1]', '$.x']);
    expect(byId(list, '$.x')).toMatchObject({ change: 'removed', value: 1, set: true });
    expect(byId(list, '$.legs[-2]')).toMatchObject({ change: 'removed', name: 1, path: ['legs', -2], shape: 'object' });
    expect(byId(list, '$.legs[-2].m')).toMatchObject({ change: 'removed', value: 'b', depth: 2 });
    expect(byId(list, '$.legs[1]').change).toBeUndefined();
    expect(byId(list, '$.legs[1]').position).toBe(3);
  });

  it('marks what is inside a value of another kind as added', () => {
    const diff = compare(parse('{"a":1}'), parse('{"a":{"x":1}}'));
    const list = rows('{"a":{"x":1}}', { diff, open: new Set(['$.a']) });
    expect(byId(list, '$.a')).toMatchObject({ change: 'changed', other: 1, inside: 0 });
    expect(byId(list, '$.a.x').change).toBe('added');
  });

  it('starts below the root', () => {
    const list = rows('{"legs":[{"m":"a"}],"n":1}', { model, root: ['legs'], open: new Set(['$.legs[0]']) });
    expect(ids(list)).toEqual(['$.legs[0]', '$.legs[0].m']);
    expect(byId(list, '$.legs[0]')).toMatchObject({ depth: 0, parent: undefined });
    expect(byId(list, '$.legs[0].m').node?.types).toEqual(['STRING']);
  });

  it('gives no rows for {}', () => {
    expect(rows('{}')).toEqual([]);
    expect(rows('{}', { model })).toEqual([]);
  });

  it('writes odd field names as paths can read them', () => {
    expect(ids(rows('{"a b":1,"c.d":{"e":2}}', { open: new Set(['$["c.d"]']) }))).toEqual([
      '$["a b"]',
      '$["c.d"]',
      '$["c.d"].e',
    ]);
  });
});

describe('preview', () => {
  it('keeps every digit and quotes strings', () => {
    expect(preview(parse('[12345678901234567890,"a",null,true]'))).toBe('[4] 12345678901234567890, "a", null, true');
    expect(preview(parse('{"b":[1,2],"a":"x","c":{"d":1}}'))).toBe('{ a: "x", b: [2], c: {…} }');
    expect(preview(parse('[]'))).toBe('[]');
    expect(preview(parse('{}'))).toBe('{}');
  });

  it('says when there is more', () => {
    expect(preview(parse('[1,2,3,4,5]'))).toBe('[5] 1, 2, 3, 4, …');
    expect(preview(parse('{"a":1,"b":2,"c":3,"d":4,"e":5}'))).toBe('{ a: 1, b: 2, c: 3, d: 4, … }');
  });

  it('is at most 60 characters', () => {
    const long = preview(parse(`["${'x'.repeat(100)}"]`));
    expect(long).toHaveLength(60);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('copyText', () => {
  const list = rows('{"s":"a \\"b\\"","n":532.50,"o":{"b":1,"a":[1]},"z":null}');
  it('copies a string as its text and the rest as JSON', () => {
    expect(copyText(byId(list, '$.s'), 'value')).toBe('a "b"');
    expect(copyText(byId(list, '$.n'), 'value')).toBe('532.50');
    expect(copyText(byId(list, '$.z'), 'value')).toBe('null');
    expect(copyText(byId(list, '$.o'), 'value')).toBe('{\n  "a": [\n    1\n  ],\n  "b": 1\n}');
  });

  it('copies the path', () => {
    expect(copyText(byId(list, '$.o'), 'path')).toBe('$.o');
    expect(copyText(byId(rows('{"a b":1}'), '$["a b"]'), 'path')).toBe('$["a b"]');
  });

  it('copies the id as the path under each element, and a field named * as it is', () => {
    const each = rows('{"legs":[]}', { model, showUnset: true, open: new Set(['$.legs', '$.legs[*]']) });
    expect(copyText(byId(each, '$.legs[*].m'), 'path')).toBe('$.legs[*].m');
    expect(copyText(byId(each, '$.legs[*]'), 'path')).toBe('$.legs[*]');
    expect(copyText(byId(rows('{"*":1}'), '$["*"]'), 'path')).toBe('$["*"]');
  });

  it('has no path for a removed row', () => {
    const diff = compare(parse('{"legs":[{"m":"a"},{"m":"b"}]}'), parse('{"legs":[{"m":"a"}]}'));
    const list = rows('{"legs":[{"m":"a"}]}', { diff, open: new Set(['$.legs']) });
    const removed = list.find((r) => r.change === 'removed')!;
    expect(removed.id).toBe('$.legs[-2]');
    expect(copyText(removed, 'path')).toBe('');
  });
});

describe('changedRows', () => {
  const before = parse('{"a":{"b":1,"c":2},"gone":{"x":1},"legs":[{"m":"a"},{"m":"b"},{"m":"c"}],"n":1}');
  const after = parse('{"a":{"b":2,"c":2,"d":{"e":1}},"legs":[{"m":"a"},{"m":"c"}],"n":{"k":1}}');
  const diff = compare(before, after);

  it('gives one row per change, in the order of changesOf, with the ids of the tree', () => {
    const { top } = changedRows({ data: after, root: [], open: new Set(), showUnset: false, diff });
    expect(top).toEqual(['$.a.b', '$.a.d', '$.gone', '$.legs[-2]', '$.n']);
    expect(top).toHaveLength(changesOf(diff).length);
    expect(changesOf(diff).map((c) => c.kind)).toEqual(['changed', 'added', 'removed', 'removed', 'changed']);
  });

  it('lists every marked row too, also those inside an added, removed or changed one', () => {
    const { all } = changedRows({ data: after, root: [], open: new Set(), showUnset: false, diff });
    expect(all).toEqual(['$.a.b', '$.a.d', '$.a.d.e', '$.gone', '$.gone.x', '$.legs[-2]', '$.legs[-2].m', '$.n', '$.n.k']);
  });

  it('keeps to the part open alone', () => {
    const { top } = changedRows({ data: after, root: ['a'], open: new Set(), showUnset: false, diff });
    expect(top).toEqual(['$.a.b', '$.a.d']);
  });
});

describe('empty', () => {
  it('marks an object or list that opens to nothing, and never opens it', () => {
    const list = rows('{"e":{},"l":[],"o":{"x":1},"n":null}', { open: new Set(['$.e', '$.l']) });
    expect(byId(list, '$.e')).toMatchObject({ shape: 'object', empty: true, open: false });
    expect(byId(list, '$.l')).toMatchObject({ shape: 'list', empty: true, open: false });
    expect(byId(list, '$.o').empty).toBe(false);
    expect(byId(list, '$.n').empty).toBe(false);
  });

  it('does not mark one with unset fields or each element on show, or with removed children', () => {
    const shown = rows('{"o":{},"legs":[]}', { model, showUnset: true });
    expect(byId(shown, '$.o').empty).toBe(false);
    expect(byId(shown, '$.legs').empty).toBe(false);
    const diff = compare(parse('{"o":{"q":1}}'), parse('{"o":{}}'));
    expect(byId(rows('{"o":{}}', { diff }), '$.o').empty).toBe(false);
  });
});

describe('ancestorIds', () => {
  it('lists the rows above, outermost first', () => {
    expect(ancestorIds('$.a')).toEqual([]);
    expect(ancestorIds('$.a.b[0].c')).toEqual(['$.a', '$.a.b', '$.a.b[0]']);
    expect(ancestorIds('$["a.b[1]"][0]["c\\"]"]')).toEqual(['$["a.b[1]"]', '$["a.b[1]"][0]']);
    expect(ancestorIds('$.legs[-2].m')).toEqual(['$.legs', '$.legs[-2]']);
  });
});

describe('openAll', () => {
  it('returns every row and ignores open', () => {
    const data = '{"a":{"x":{"y":1}},"b":[1]}';
    expect(ids(rows(data, { openAll: true }))).toEqual(['$.a', '$.a.x', '$.a.x.y', '$.b', '$.b[0]']);
    expect(byId(rows(data, { openAll: true }), '$.a').open).toBe(true);
    expect(ids(rows(data, { openAll: true, open: new Set(['$.b']) }))).toHaveLength(5);
  });
});

describe('hasFieldHistory', () => {
  it('has one for a field named *, none under each element of an empty list or for a removed row', () => {
    const star = rows('{"*":{"m":1}}', { openAll: true });
    expect(hasFieldHistory(byId(star, '$["*"]'))).toBe(true);
    expect(hasFieldHistory(byId(star, '$["*"].m'))).toBe(true);
    const each = rows('{"legs":[]}', { model, showUnset: true, openAll: true });
    expect(hasFieldHistory(byId(each, '$.legs[*]'))).toBe(false);
    expect(hasFieldHistory(byId(each, '$.legs[*].m'))).toBe(false);
    expect(hasFieldHistory({ ...byId(star, '$["*"]'), change: 'removed' })).toBe(false);
    expect(hasFieldHistory(undefined)).toBe(false);
  });
});
