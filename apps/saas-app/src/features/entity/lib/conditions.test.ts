import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseExact } from '../../../api/exactJson';

const browser = vi.hoisted(() => ({ keeps: true }));
vi.mock('../../../api/exactJson', async (orig) => ({
  ...(await orig<typeof import('../../../api/exactJson')>()),
  keepsNumbers: () => browser.keeps,
}));

import { canPick, conditionOf, findRequestOf, looseLists, NUMBERS_OFF, pickable, pickOff, pickText, type Pick } from './conditions';
import { compare } from './compare';
import type { Json } from './json';
import { parseSimpleView } from '../../../api/schema/model';
import { visibleRows, type Row } from './rows';

const parse = (text: string) => parseExact(text) as Json;
const pick = (path: Pick['path'], value: Json, list: Pick['list'] = 'any'): Pick => ({ path, value, fromVersion: 1, list });

function rowsOf(data: string, more: { other?: string; showUnset?: boolean } = {}): Row[] {
  const model = parseSimpleView({
    model: {
      $: { '#.legs': 'OBJECT', '.ref': 'STRING', '.u': 'STRING', '#.e': 'OBJECT' },
      '$.legs[*]': { '#': 'ARRAY_ELEMENT', '.mode': 'STRING' },
    },
  });
  const value = parse(data);
  return visibleRows({
    data: value,
    model,
    root: [],
    open: new Set(),
    openAll: true,
    showUnset: more.showUnset ?? false,
    diff: more.other === undefined ? undefined : compare(parse(more.other), value),
  });
}
const row = (rows: Row[], id: string) => rows.find((r) => r.id === id)!;

afterEach(() => {
  browser.keeps = true;
});

describe('conditionOf', () => {
  it('sends a number as a JSON number, digit for digit', () => {
    expect(JSON.stringify(conditionOf([pick(['big'], parse('12345678901234567890'))]))).toBe(
      '{"type":"group","operator":"AND","conditions":[{"type":"simple","jsonPath":"$.big","operatorType":"EQUALS","value":12345678901234567890}]}',
    );
  });

  it('asks for null or not set with IS_NULL', () => {
    expect(conditionOf([pick(['ref'], null)]).conditions[0]).toEqual({ type: 'simple', jsonPath: '$.ref', operatorType: 'IS_NULL' });
  });

  it('adds the state last', () => {
    expect(conditionOf([pick(['ref'], 'x')], 'BOOKED').conditions[1]).toEqual({
      type: 'lifecycle',
      field: 'state',
      operatorType: 'EQUALS',
      value: 'BOOKED',
    });
  });

  it('writes list positions as [*] in any element, else as the position', () => {
    const [any, here] = conditionOf([pick(['legs', 1, 'mode'], 'SEA'), pick(['legs', 1, 'mode'], 'SEA', 'position')]).conditions;
    expect(any).toMatchObject({ jsonPath: '$.legs[*].mode', value: 'SEA' });
    expect(here).toMatchObject({ jsonPath: '$.legs[1].mode', value: 'SEA' });
  });

  it('keeps strings, booleans and a string of digits as they are', () => {
    const values = conditionOf([pick(['a'], '5'), pick(['b'], false), pick(['c'], 5)]).conditions.map((c) => c.value);
    expect(values).toEqual(['5', false, 5]);
  });
});

describe('picks that read the same', () => {
  const sea0 = pick(['legs', 0, 'mode'], 'SEA');
  const sea1 = pick(['legs', 1, 'mode'], 'SEA');

  it('are one condition, one chip and one column', () => {
    expect(conditionOf([sea0, sea1]).conditions).toHaveLength(1);
    const request = findRequestOf({ entityName: 'shipment', modelVersion: 1 }, [sea0, sea1]);
    expect(request.conditions.map((c) => c.text)).toEqual(['$.legs[*].mode = "SEA"']);
    expect(request.columns).toEqual(['$.legs[*].mode']);
    expect(looseLists([sea0, sea1])).toEqual([]);
  });

  it('stay two at their positions, and two values of one field are one column', () => {
    expect(conditionOf([{ ...sea0, list: 'position' }, { ...sea1, list: 'position' }]).conditions).toHaveLength(2);
    const request = findRequestOf({ entityName: 'shipment', modelVersion: 1 }, [sea0, pick(['legs', 1, 'mode'], 'AIR')]);
    expect(request.conditions).toHaveLength(2);
    expect(request.columns).toEqual(['$.legs[*].mode']);
  });
});

describe('pickText', () => {
  it('reads as a condition', () => {
    expect(pickText(pick(['ref'], null))).toBe('$.ref is null or not set');
    expect(pickText(pick(['legs', 0, 'mode'], 'SEA'))).toBe('$.legs[*].mode = "SEA"');
    expect(pickText(pick(['legs', 0, 'mode'], 'SEA', 'position'))).toBe('$.legs[0].mode = "SEA"');
    expect(pickText(pick(['big'], parse('12345678901234567890')))).toBe('$.big = 12345678901234567890');
  });
});

describe('looseLists', () => {
  it('names a list with two conditions in any element', () => {
    const mode = pick(['legs', 0, 'mode'], 'SEA');
    const to = pick(['legs', 1, 'to'], 'JFK');
    expect(looseLists([mode, to])).toEqual(['legs']);
    expect(looseLists([mode, { ...to, list: 'position' }])).toEqual([]);
    expect(looseLists([mode, pick(['ref'], 'x')])).toEqual([]);
  });

  it('names inner lists by their path', () => {
    const a = pick(['p', 0, 'items', 0, 'a'], 1);
    const b = pick(['p', 0, 'items', 2, 'b'], 2);
    expect(looseLists([a, b])).toEqual(['p', 'p[*].items']);
  });
});

describe('canPick', () => {
  it('takes a set simple value, null included', () => {
    const rows = rowsOf('{"ref":"x","u":null,"legs":[{"mode":"SEA"}]}');
    expect(canPick(row(rows, '$.ref'))).toBe(true);
    expect(canPick(row(rows, '$.u'))).toBe(true);
    expect(canPick(row(rows, '$.legs[0].mode'))).toBe(true);
  });

  it('refuses objects, lists, unset places and names cyoda-go cannot search', () => {
    const rows = rowsOf('{"legs":[{"mode":"SEA"}],"e":{},"a b":1}', { showUnset: true });
    expect(canPick(row(rows, '$.legs'))).toBe(false);
    expect(canPick(row(rows, '$.legs[0]'))).toBe(false);
    expect(canPick(row(rows, '$.e'))).toBe(false);
    expect(canPick(row(rows, '$.ref'))).toBe(false);
    expect(canPick(row(rows, '$["a b"]'))).toBe(false);
  });

  it('refuses numbers, with the reason, where the browser cannot keep their digits', () => {
    const rows = rowsOf('{"ref":"x","u":null,"legs":[{"mode":"SEA"}],"n":12345678901234567890,"b":true}');
    browser.keeps = false;
    expect(canPick(row(rows, '$.n'))).toBe(false);
    expect(pickable(row(rows, '$.n'))).toBe(true);
    expect(pickOff(row(rows, '$.n'))).toBe(NUMBERS_OFF);
    expect(NUMBERS_OFF).toBe('This browser cannot keep every digit of a number, so numbers cannot be used to find entities.');
    for (const id of ['$.ref', '$.u', '$.b']) {
      expect(canPick(row(rows, id))).toBe(true);
      expect(pickOff(row(rows, id))).toBeUndefined();
    }
    browser.keeps = true;
    expect(canPick(row(rows, '$.n'))).toBe(true);
  });

  it('refuses a value only the other version has', () => {
    const rows = rowsOf('{"legs":[]}', { other: '{"ref":"x","legs":[{"mode":"SEA"}]}' });
    expect(row(rows, '$.ref').change).toBe('removed');
    expect(canPick(row(rows, '$.ref'))).toBe(false);
  });
});

describe('findRequestOf', () => {
  it('has one condition per pick and the state, and the fields as columns', () => {
    const ref = { entityName: 'shipment', modelVersion: 1 };
    const request = findRequestOf(ref, [pick(['legs', 0, 'mode'], 'SEA'), pick(['ref'], null)], 'BOOKED');
    expect(request.modelRef).toBe(ref);
    expect(request.conditions.map((c) => c.text)).toEqual(['$.legs[*].mode = "SEA"', '$.ref is null or not set', 'state = BOOKED']);
    expect(request.conditions[2].condition).toEqual({ type: 'lifecycle', field: 'state', operatorType: 'EQUALS', value: 'BOOKED' });
    expect(request.columns).toEqual(['$.legs[*].mode', '$.ref']);
  });
});
