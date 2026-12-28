import { describe, expect, it } from 'vitest';
import { compare } from './compare';
import { parseExact } from '../../../api/exactJson';
import type { Json } from './json';
import { parseSimpleView } from '../../../api/schema/model';
import type { RowsInput } from './rows';
import { findInEntity, parentsOf, splitMatch } from './search';

const parse = (text: string) => parseExact(text) as Json;
const model = parseSimpleView({
  model: { $: { '#.legs': 'OBJECT', '.ref': 'STRING', '.note': 'STRING' }, '$.legs[*]': { '#': 'ARRAY_ELEMENT', '.mode': 'STRING' } },
});
const DATA = '{"ref":"Alpha","big":12345678901234567890,"price":1.5,"legs":[{"mode":"sea"},{"mode":"air"}],"flag":true,"nil":null}';

function find(query: string, more: Partial<RowsInput> = {}, data = DATA) {
  return findInEntity(query, { data: parse(data), root: [], open: new Set(), showUnset: false, ...more });
}

describe('findInEntity', () => {
  it('matches names and values, ignoring case', () => {
    expect(find('ALPHA').here).toEqual(['$.ref']);
    expect(find('Ref').here).toEqual(['$.ref']);
    expect(find('tru').here).toEqual(['$.flag']);
    expect(find('nul').here).toEqual(['$.nil']);
  });
  it('does not match the quotes of a string', () => {
    expect(find('"alpha"').here).toEqual([]);
  });
  it('finds a number by its digits', () => {
    expect(find('7890').here).toEqual(['$.big']);
  });
  it('finds paths with and without list positions', () => {
    expect(find('legs[0].mode').here).toEqual(['$.legs[0].mode']);
    expect(find('$.legs[0].mode').here).toEqual(['$.legs[0].mode']);
    expect(find('$.legs[*].mode').here).toEqual(['$.legs[0].mode', '$.legs[1].mode']);
    expect(find('$.legs').here).toEqual(['$.legs']);
    expect(find('egs[0].mode').here).toEqual([]);
  });
  it('finds both a value and a path for .5, once', () => {
    expect(find('.5').here).toEqual(['$.price']);
    expect(find('.5', {}, '{"a":{"5":1},"p":1.5}').here).toEqual(['$.a.5', '$.p']);
    expect(find('.5', {}, '{"a":{"5":1.5}}').here).toEqual(['$.a.5']);
  });
  it('is in row order whatever is open', () => {
    expect(find('mode', { open: new Set() }).here).toEqual(['$.legs[0].mode', '$.legs[1].mode']);
  });
  it('counts unset matches unless they are shown', () => {
    expect(find('note')).toMatchObject({ here: [], unset: 0 });
    expect(find('note', { model })).toMatchObject({ here: [], unset: 1 });
    expect(find('note', { model, showUnset: true })).toMatchObject({ here: ['$.note'], unset: 0 });
  });
  it('counts matches outside the root', () => {
    const r = find('air', { root: ['legs'] });
    expect(r.here).toEqual(['$.legs[1].mode']);
    expect(r.outside).toBe(0);
    expect(find('a', { root: ['legs'] }).outside).toBeGreaterThan(0);
    expect(find('alpha', { root: ['legs'] })).toMatchObject({ here: [], outside: 1 });
    expect(find('alpha')).toMatchObject({ outside: 0 });
  });
  it('counts unset matches outside only when they are shown', () => {
    expect(find('note', { model, root: ['legs'] })).toMatchObject({ outside: 0, unset: 0 });
    expect(find('note', { model, root: ['legs'], showUnset: true })).toMatchObject({ outside: 1 });
  });
  it('does not search removed rows', () => {
    const diff = compare(parse('{"gone":1,"a":1}'), parse('{"a":1}'));
    expect(find('gone', { diff }, '{"a":1}').here).toEqual([]);
    expect(find('a', { diff }, '{"a":1}').here).toEqual(['$.a']);
  });
  it('finds nothing for a blank query', () => {
    expect(find('')).toEqual({ here: [], outside: 0, unset: 0 });
    expect(find('   ')).toEqual({ here: [], outside: 0, unset: 0 });
  });
  it('searches 2,000 rows without freezing the page', () => {
    const items = Array.from({ length: 2000 }, (_, i) => `{"k":"v${i}"}`);
    const input: RowsInput = { data: parse(`{"list":[${items.join(',')}]}`), root: [], open: new Set(), showUnset: false };
    // A first call also pays for loading and compiling the code: it is not what is measured.
    findInEntity('v0', input);
    const start = performance.now();
    const r = findInEntity('v1999', input);
    // Room for a loaded machine: it guards against a search that grows faster than the rows, which takes
    // seconds here; a search typed in takes well under 100 ms (section 13), as the browser test of 10,000 rows shows.
    expect(performance.now() - start).toBeLessThan(500);
    expect(r.here).toEqual(['$.list[1999].k']);
  });
});

describe('parentsOf', () => {
  it('returns every ancestor, not the ids themselves or $', () => {
    expect([...parentsOf(['$.a.b[1].c', '$.x'])].sort()).toEqual(['$.a', '$.a.b', '$.a.b[1]']);
    expect(parentsOf(['$.a']).size).toBe(0);
  });
});

describe('splitMatch', () => {
  it('marks every occurrence, ignoring case', () => {
    expect(splitMatch('Banana', 'AN')).toEqual([
      { text: 'B', hit: false },
      { text: 'an', hit: true },
      { text: 'an', hit: true },
      { text: 'a', hit: false },
    ]);
  });
  it('gives one piece for a blank query or no hit', () => {
    expect(splitMatch('abc', ' ')).toEqual([{ text: 'abc', hit: false }]);
    expect(splitMatch('abc', 'x')).toEqual([{ text: 'abc', hit: false }]);
  });
  it('gives the text back when joined', () => {
    expect(splitMatch('aXbxX', 'x').map((p) => p.text).join('')).toBe('aXbxX');
  });
});
