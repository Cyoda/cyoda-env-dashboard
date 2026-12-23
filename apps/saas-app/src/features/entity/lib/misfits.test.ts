import { describe, expect, it } from 'vitest';
import { parseMisfits, parseFieldPath } from './misfits';

describe('parseMisfits', () => {
  it('places each misfit at its path', () => {
    expect(
      parseMisfits(
        'Validation failed: zz: unexpected field not present in model; legs[0].m: value of type INTEGER is not compatible with [STRING]',
      ),
    ).toEqual({
      placed: [
        { path: ['zz'], message: 'unexpected field not present in model' },
        { path: ['legs', 0, 'm'], message: 'value of type INTEGER is not compatible with [STRING]' },
      ],
    });
  });

  it('keeps a text it cannot read whole', () => {
    expect(parseMisfits('something new')).toEqual({ placed: [], rest: 'something new' });
  });

  it('keeps the parts it cannot place as cyoda-go wrote them', () => {
    expect(parseMisfits('Validation failed: a.b: expected scalar, got array; depth exceeded')).toEqual({
      placed: [{ path: ['a', 'b'], message: 'expected scalar, got array' }],
      rest: 'depth exceeded',
    });
  });

  it('reads a misfit without the "Validation failed" lead-in, and an empty text as nothing', () => {
    expect(parseMisfits('zz: unexpected field not present in model')).toEqual({
      placed: [{ path: ['zz'], message: 'unexpected field not present in model' }],
    });
    expect(parseMisfits('')).toEqual({ placed: [] });
  });
});

describe('parseFieldPath', () => {
  it('reads dotted paths with list positions', () => {
    expect(parseFieldPath('legs[0].m')).toEqual(['legs', 0, 'm']);
    expect(parseFieldPath('$.a.b[12]')).toEqual(['a', 'b', 12]);
    expect(parseFieldPath('price')).toEqual(['price']);
  });

  it('gives nothing for what is not a path', () => {
    expect(parseFieldPath('two words')).toBeUndefined();
    expect(parseFieldPath('a..b')).toBeUndefined();
    expect(parseFieldPath('')).toBeUndefined();
    expect(parseFieldPath('a[x]')).toBeUndefined();
  });
});
