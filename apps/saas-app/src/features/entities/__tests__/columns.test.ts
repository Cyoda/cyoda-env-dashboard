import { describe, expect, it } from 'vitest';
import { ExactNumber, type Json } from '../../../api/exactJson';
import { cellText, columnTitle } from '../columns';

const data: Json = {
  amount: new ExactNumber('12345678901234567890'),
  legs: [{ mode: 'SEA', stops: [1, 2] }, { mode: null, stops: [] }, { stops: [new ExactNumber('3.10')] }],
  meta: { tags: [] },
  flag: false,
};

describe('a searched field in a cell', () => {
  it.each([
    ['$.amount', '12345678901234567890'],
    ['$.flag', 'false'],
    ['$.legs[*].mode', '"SEA", null, not set'],
    ['$.legs[0].mode', '"SEA"'],
    ['$.legs[5].mode', 'not set'],
    ['$.legs[*].stops[*]', '1, 2, 3.10'],
    ['$.meta.tags[*]', 'not set'],
    ['$.missing', 'not set'],
    ['$.amount.x', 'not set'],
    ['$.legs[0]', '{"mode":"SEA","stops":[1,2]}'],
    ['not a path', 'not set'],
  ])('%s', (path, text) => {
    expect(cellText(data, path)).toBe(text);
  });

  it('without data, nothing is set', () => {
    expect(cellText(undefined, '$.amount')).toBe('not set');
  });

  it('is headed by its path without $.', () => {
    expect(columnTitle('$.legs[*].mode')).toBe('legs[*].mode');
  });
});
