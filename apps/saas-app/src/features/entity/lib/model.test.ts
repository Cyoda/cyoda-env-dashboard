import { describe, expect, it } from 'vitest';
import sample from './model.fixture.json';
import { choices, nodeAt, parseSimpleView, typesLabel, uniqueKeysOf } from './model';
import type { Path } from './path';

const answer = {
  currentState: 'LOCKED',
  model: {
    $: {
      '#.legs': 'OBJECT', '#.mix': 'OBJECT', '#.o': 'OBJECT', '.deep[*][*]': 'INTEGER', '.em[*]': 'NULL', '.mix[*]': 'INTEGER',
      '.n': 'INTEGER', '.o': 'INTEGER', '.p': '[INTEGER, STRING]', '.tags[*]': 'STRING',
    },
    '$.legs[*]': { '#': 'ARRAY_ELEMENT', '.m': 'STRING' },
    '$.mix[*]': { '#': 'ARRAY_ELEMENT', '.a': 'INTEGER' },
    '$.o': { '.q': 'INTEGER' },
  },
  uniqueKeys: [{ id: 'by-n', fields: ['$.n'] }],
};

describe('parseSimpleView', () => {
  const model = parseSimpleView(answer);
  const label = (...p: Path) => typesLabel(nodeAt(model, p)!);

  it('reads types and structure', () => {
    expect(label('p')).toBe('INTEGER | STRING');
    expect(label('o')).toBe('INTEGER | OBJECT');
    expect(label('legs')).toBe('ARRAY of OBJECT');
    expect(label('mix')).toBe('ARRAY of INTEGER | OBJECT');
    expect(label('deep')).toBe('ARRAY of ARRAY of INTEGER');
    expect(label('em')).toBe('ARRAY of NULL');
    expect(label('legs', 7, 'm')).toBe('STRING');
    expect(nodeAt(model, ['nope'])).toBeUndefined();
    expect(uniqueKeysOf(model, ['n'])).toEqual(['by-n']);
  });

  it('throws on forms it does not know', () => {
    expect(() => parseSimpleView({ model: 5 })).toThrow();
    expect(() => parseSimpleView(null)).toThrow();
    expect(() => parseSimpleView({ model: { $: 3 } })).toThrow(/\$/);
    expect(() => parseSimpleView({ model: { $: { '.a': 4 } } })).toThrow(/\.a/);
    expect(() => parseSimpleView({ model: { $: { a: 'STRING' } } })).toThrow();
    expect(() => parseSimpleView({ model: { $: { '.a': ['STRING', 4] } } })).toThrow();
  });
});

describe('the cyoda-go 0.9.1 sample', () => {
  const model = parseSimpleView(sample);
  const label = (...p: Path) => typesLabel(nodeAt(model, p)!);

  it('labels fields', () => {
    expect(label('p')).toBe('INTEGER | STRING');
    expect(label('o')).toBe('INTEGER | OBJECT');
    expect(label('x')).toBe('INTEGER | ARRAY of INTEGER');
    expect(label('legs')).toBe('ARRAY of OBJECT');
    expect(label('mix')).toBe('ARRAY of INTEGER | OBJECT');
    expect(label('deep')).toBe('ARRAY of ARRAY of INTEGER');
    expect(label('deeper')).toBe('ARRAY of ARRAY of OBJECT');
    expect(label('em')).toBe('ARRAY of NULL');
    expect(label('legs', 3, 'stops', 0, 'tags')).toBe('ARRAY of STRING');
    expect(label('legs', 0, 'geo', 'lat')).toBe('DOUBLE');
    expect(label('o', 'r', 's')).toBe('STRING');
    expect(label('deeper', 1, 2, 'z')).toBe('BOOLEAN');
  });

  it('gives choices', () => {
    expect(choices(nodeAt(model, ['x'])!)).toEqual(['INTEGER', 'ARRAY']);
    expect(choices(nodeAt(model, ['o'])!)).toEqual(['INTEGER', 'OBJECT']);
    expect(choices(nodeAt(model, ['p'])!)).toEqual(['INTEGER', 'STRING']);
    expect(choices(nodeAt(model, ['mix'])!)).toEqual(['ARRAY']);
  });

  it('finds unique keys, also for list positions', () => {
    expect(uniqueKeysOf(model, ['n'])).toEqual(['by-n', 'by-n-q']);
    expect(uniqueKeysOf(model, ['o', 'q'])).toEqual(['by-n-q']);
    expect(uniqueKeysOf(model, ['p'])).toEqual([]);
    const m = parseSimpleView({ model: { $: {} }, uniqueKeys: [{ id: 'k', fields: ['$.legs[*].m'] }] });
    expect(uniqueKeysOf(m, ['legs', 4, 'm'])).toEqual(['k']);
    expect(uniqueKeysOf(m, ['legs', 'm'])).toEqual([]);
  });

  it('knows an object marker without a section', () => {
    const m = parseSimpleView({ model: { $: { '#.a': 'OBJECT' } } });
    expect(nodeAt(m, ['a'])!.fields?.size).toBe(0);
  });
});
