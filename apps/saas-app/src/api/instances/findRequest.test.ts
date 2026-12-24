import { describe, expect, it } from 'vitest';
import { ExactNumber } from '../exactJson';
import { allOf, readFindRequest, writeFindRequest, type FindRequest } from './findRequest';

const BIG = '12345678901234567890';
const request: FindRequest = {
  modelRef: { entityName: 'shipment', modelVersion: 1 },
  conditions: [
    { text: `$.amount = ${BIG}`, condition: { type: 'simple', jsonPath: '$.amount', operatorType: 'EQUALS', value: new ExactNumber(BIG) } },
    { text: 'state = SENT', condition: { type: 'lifecycle', field: 'state', operatorType: 'EQUALS', value: 'SENT' } },
  ],
  columns: ['$.amount'],
};

describe('the find request in history', () => {
  it('survives the clone the browser makes of history state, digit for digit', () => {
    const state = structuredClone(writeFindRequest(request));
    const read = readFindRequest(state);
    expect(read).toBeDefined();
    expect(JSON.stringify(read!.conditions[0].condition)).toBe(
      `{"type":"simple","jsonPath":"$.amount","operatorType":"EQUALS","value":${BIG}}`,
    );
    expect(JSON.stringify(read)).toBe(JSON.stringify(request));
  });

  it('reads nothing from state that is not a find request', () => {
    const write = (value: unknown) => ({ find: JSON.stringify(value) });
    for (const state of [
      undefined,
      null,
      'x',
      { find: 5 },
      { find: '{' },
      write({ ...request, modelRef: { entityName: 'shipment' } }),
      write({ ...request, modelRef: { entityName: 'shipment', modelVersion: '1' } }),
      write({ ...request, conditions: [{ text: 'x' }] }),
      write({ ...request, conditions: [{ text: 'x', condition: [] }] }),
      write({ ...request, columns: [1] }),
      write({ ...request, columns: undefined }),
    ]) {
      expect(readFindRequest(state)).toBeUndefined();
    }
  });
});

describe('the conditions of a find request together', () => {
  it('must all hold: one group with AND, in their order', () => {
    expect(JSON.stringify(allOf(request.conditions.map((c) => c.condition)))).toBe(
      `{"type":"group","operator":"AND","conditions":[{"type":"simple","jsonPath":"$.amount","operatorType":"EQUALS","value":${BIG}},` +
        '{"type":"lifecycle","field":"state","operatorType":"EQUALS","value":"SENT"}]}',
    );
  });
});
