import { describe, expect, it } from 'vitest';
import { readFields, shownFields, type Field } from './fields';
import { MODEL, simpleView } from './model.testdata';

const { fields } = readFields(MODEL);
const at = (path: string): Field => {
  const field = fields.find((f) => f.path === path);
  if (!field) throw new Error(`no field ${path}`);
  return field;
};
const paths = (list: Field[]) => list.map((f) => f.path);

describe('readFields', () => {
  it('puts the fields of an object or a list below it, by name', () => {
    expect(fields.map((f) => `${f.depth} ${f.path} ${f.types}`)).toEqual([
      '0 $.10 INTEGER',
      '0 $.9 INTEGER',
      '0 $.deep ARRAY of ARRAY of INTEGER',
      '0 $.em ARRAY of NULL',
      '0 $.eo OBJECT',
      '0 $.legs ARRAY of OBJECT',
      '1 $.legs[*].m STRING',
      '0 $.mix ARRAY of INTEGER | OBJECT',
      '1 $.mix[*].a INTEGER',
      '0 $.n INTEGER | STRING',
      '0 $.nul NULL',
      '0 $.o INTEGER | OBJECT',
      '1 $.o.q INTEGER',
      '0 $.x INTEGER | ARRAY of INTEGER',
    ]);
    expect(at('$.legs[*].m')).toMatchObject({ name: 'm', parent: '$.legs', container: false });
    expect(at('$.legs')).toMatchObject({ name: 'legs', parent: undefined, container: true });
    expect(at('$.eo').container).toBe(false);
  });

  it.each([
    ['$.n', [{ path: '$.n', types: ['INTEGER', 'STRING'] }]],
    ['$.legs[*].m', [{ path: '$.legs[*].m', types: ['STRING'] }]],
    ['$.x', [{ path: '$.x', types: ['INTEGER'] }, { path: '$.x[*]', types: ['INTEGER'] }]],
    ['$.mix', [{ path: '$.mix[*]', types: ['INTEGER'] }]],
    ['$.deep', [{ path: '$.deep[*][*]', types: ['INTEGER'] }]],
    ['$.o', [{ path: '$.o', types: ['INTEGER'] }]],
    ['$.legs', []],
    ['$.eo', []],
    ['$.nul', []],
    ['$.em', []],
  ])('says what %s can be searched by', (path, searches) => {
    expect(at(path).searches).toEqual(searches);
  });

  it('copes with names cyoda-go cannot search, and with odd ones', () => {
    const odd = readFields(simpleView({ $: { '.__proto__': '[NULL, STRING]' }, '$["a c"]': { '.d': 'STRING' } })).fields;
    expect(odd.map((f) => [f.path, f.searches])).toEqual([
      ['$.__proto__', [{ path: '$.__proto__', types: ['STRING'] }]],
      ['$["a c"]', []],
      ['$["a c"].d', []],
    ]);
  });

  it('knows the unique keys of a field', () => {
    const byN = { id: 'by-n', fields: ['$.n'] };
    const byNQ = { id: 'by-n-q', fields: ['$.n', '$.o.q'] };
    expect(at('$.n').uniqueKeys).toEqual([byN, byNQ]);
    expect(at('$.o.q').uniqueKeys).toEqual([byNQ]);
    expect(fields.filter((f) => f.uniqueKeys.length > 0)).toHaveLength(2);
  });

  it('says whether the model is unlocked', () => {
    expect(readFields('{"currentState":"UNLOCKED","model":{"$":{}}}').unlocked).toBe(true);
    expect(readFields('{"currentState":"LOCKED","model":{"$":{}}}')).toEqual({ fields: [], unlocked: false });
    expect(readFields('{"model":{"$":{}}}').unlocked).toBe(false);
  });

  it.each(['<html>', '', '[]', 'null', '{"model":{"x":1}}'])('throws for %s', (text) => {
    expect(() => readFields(text)).toThrow();
  });
});

describe('shownFields', () => {
  const all = () => true;
  const none = () => false;

  it('hides all that is in something closed, also what is open further down', () => {
    expect(paths(shownFields(fields, '', none))).toEqual(paths(fields.filter((f) => f.depth === 0)));
    expect(shownFields(fields, '', all)).toEqual(fields);
    const deep = readFields(simpleView({ '$.a.b': { '.c': 'STRING' } })).fields;
    expect(paths(shownFields(deep, '', (path) => path === '$.a.b'))).toEqual(['$.a']);
  });

  it('finds a part of the name or path, with what it is in', () => {
    expect(paths(shownFields(fields, ' LEGS ', all))).toEqual(['$.legs', '$.legs[*].m']);
    expect(paths(shownFields(fields, 'q', all))).toEqual(['$.o', '$.o.q']);
    expect(paths(shownFields(fields, 'q', none))).toEqual(['$.o']);
    expect(paths(shownFields(fields, '[*]', all))).toEqual(['$.legs', '$.legs[*].m', '$.mix', '$.mix[*].a']);
    expect(shownFields(fields, 'zz', all)).toEqual([]);
  });

  it('keeps to the rows that are open in a large model', () => {
    const objects = Object.fromEntries(
      Array.from({ length: 100 }, (_, i) => [`$.o${i}`, Object.fromEntries(Array.from({ length: 20 }, (_, j) => [`.f${j}`, 'STRING']))]),
    );
    const large = readFields(simpleView(objects)).fields;
    expect(large).toHaveLength(2100);
    expect(shownFields(large, '', none)).toHaveLength(100);
    expect(paths(shownFields(large, '$.o42.f19', all))).toEqual(['$.o42', '$.o42.f19']);
  });
});
