import { describe, expect, it } from 'vitest';
import { ExactNumber } from '../../../api/exactJson';
import { allOf } from '../../../api/instances/findRequest';
import type { QueryCondition } from '../../../api/workflows/workflowDocTypes';
import { ADVANCED, afterTyping, wholeSearch } from '../typedSearch';

const code = { text: '$.code = "A1"', condition: { type: 'simple', jsonPath: '$.code', operatorType: 'EQUALS', value: 'A1' } };
const amount = {
  text: '$.amount = 12345678901234567890',
  condition: { type: 'simple', jsonPath: '$.amount', operatorType: 'EQUALS', value: new ExactNumber('12345678901234567890') },
};
const note = { type: 'simple', jsonPath: '$.note', operatorType: 'IS_NULL' };
const size = { type: 'simple', jsonPath: '$.size', operatorType: 'GREATER_THAN', value: 5 };
const either = { type: 'group', operator: 'OR', conditions: [note, size] };
const typed = (condition: QueryCondition) => ({ text: ADVANCED, condition });

describe('wholeSearch', () => {
  it('is nothing without conditions', () => {
    expect(wholeSearch([])).toBeUndefined();
  });

  it('is every condition in one group, to which more can be added', () => {
    expect(wholeSearch([code])).toEqual(allOf([code.condition]));
    expect(wholeSearch([code, amount])).toEqual(allOf([code.condition, amount.condition]));
  });

  it('is a typed search alone as it was typed', () => {
    expect(wholeSearch([typed(note)])).toBe(note);
    expect(wholeSearch([typed(either)])).toBe(either);
  });

  it('puts the conditions of a typed AND group beside the others, and an OR group as one of them', () => {
    expect(wholeSearch([code, typed(allOf([note, size]))])).toEqual(allOf([code.condition, note, size]));
    expect(wholeSearch([code, typed(either)])).toEqual(allOf([code.condition, either]));
  });
});

describe('afterTyping', () => {
  const before = [code, amount];

  it('keeps the chips when nothing was changed', () => {
    expect(afterTyping(wholeSearch(before)!, before)).toEqual(before);
    const mixed = [code, typed(allOf([note, size]))];
    expect(afterTyping(wholeSearch(mixed)!, mixed)).toEqual(mixed);
  });

  it('takes out the chip of a condition that was deleted', () => {
    expect(afterTyping(allOf([amount.condition]), before)).toEqual([amount]);
  });

  it('puts what is new or changed in one chip after those that stay', () => {
    expect(afterTyping(allOf([note, code.condition]), before)).toEqual([code, typed(note)]);
    expect(afterTyping(allOf([code.condition, note, size]), before)).toEqual([code, typed(allOf([note, size]))]);
  });

  it('is one chip, as typed, where no condition stays: another operator holds for all of them', () => {
    const or = { type: 'group', operator: 'OR', conditions: [code.condition, amount.condition] };
    expect(afterTyping(or, before)).toEqual([typed(or)]);
    expect(afterTyping(note, before)).toEqual([typed(note)]);
    // Every entity meets it.
    expect(afterTyping(allOf([]), before)).toEqual([typed(allOf([]))]);
  });

  it('leaves a group with something else in it as it is typed', () => {
    const odd = { ...allOf([code.condition]), extra: true };
    expect(afterTyping(odd, before)).toEqual([typed(odd)]);
  });
});
