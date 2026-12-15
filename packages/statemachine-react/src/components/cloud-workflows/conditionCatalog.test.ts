import { describe, it, expect } from 'vitest';
import { ExactNumber } from '../../gateways/exactJson';
import {
  CYODA_GO_WORKFLOW_SCHEMA_VERSION,
  checkCyodaGoSchemaVersion,
  isValidJsonPath,
  validateCyodaGoCondition,
} from './conditionCatalog';

describe('isValidJsonPath (cyoda-go grammar)', () => {
  it.each([
    '$.amount', '$.a.b', '$.tags[*]', '$.arr[0]', '$.matrix[*][*]',
    '$.orders[*].lines[*].sku', '$.snake_case-name', '$.a[2147483647]',
  ])('accepts %s', (p) => {
    expect(isValidJsonPath(p)).toBe(true);
  });

  it.each([
    '', 'amount', '$', '$.', '$..a', '$.a.', "$['x']", '$.a[', '$.a[]', '$.a[-1]',
    '$.a[0:2]', '$.a[0,1]', '$.a[?(@.x)]', '$.a[ 0]', '$.a[0]b', '$.a[0];DROP',
    '$.[0]', '$.a[2147483648]', '$.naïve',
  ])('rejects %j', (p) => {
    expect(isValidJsonPath(p)).toBe(false);
  });
});

describe('checkCyodaGoSchemaVersion', () => {
  it.each(['1.1', '1.2', '1.3', '1.4', '1.5'])('accepts %s', (v) => {
    expect(checkCyodaGoSchemaVersion(v)).toBeNull();
  });

  it.each(['1.0', '1.6', '2.1', '1', '1.0.0', '01.1', 'x'])('rejects %s', (v) => {
    expect(checkCyodaGoSchemaVersion(v)).toMatch(/version/i);
  });

  it('stamps 1.5 on new workflows', () => {
    expect(CYODA_GO_WORKFLOW_SCHEMA_VERSION).toBe('1.5');
  });
});

describe('validateCyodaGoCondition', () => {
  const simple = (over: Record<string, unknown> = {}) =>
    ({ type: 'simple', jsonPath: '$.amount', operation: 'EQUALS', value: '1', ...over });

  it('returns [] for undefined and for a valid tree', () => {
    expect(validateCyodaGoCondition(undefined, '/criterion')).toEqual([]);
    expect(validateCyodaGoCondition({
      type: 'group', operator: 'AND', conditions: [
        simple(),
        { type: 'lifecycle', field: 'state', operatorType: 'EQUALS', value: 'NEW' },
        { type: 'group', operator: 'NOT', conditions: [simple({ jsonPath: '$.tags[*]' })] },
        { type: 'array', jsonPath: '$.tags[*]', operatorType: 'EQUALS', values: ['a', null] },
      ],
    }, '/criterion')).toEqual([]);
  });

  it('flags a bare jsonPath with its location', () => {
    expect(validateCyodaGoCondition(
      { type: 'group', operator: 'AND', conditions: [simple({ jsonPath: 'amount' })] },
      '/criterion',
    )).toEqual([expect.objectContaining({ path: '/criterion/conditions/0/jsonPath' })]);
  });

  it('flags operators outside the catalog, whichever alias carries them', () => {
    for (const key of ['operation', 'operator', 'operatorType']) {
      const c: Record<string, unknown> = { type: 'simple', jsonPath: '$.a', value: '1' };
      c[key] = 'GREATER_THAN_OR_EQUAL';
      expect(validateCyodaGoCondition(c, '/c')).toEqual([
        expect.objectContaining({ path: '/c/operation', message: expect.stringContaining('GREATER_THAN_OR_EQUAL') }),
      ]);
    }
  });

  it('rejects IS_CHANGED (cloud-only change-generation operator)', () => {
    expect(validateCyodaGoCondition(simple({ operation: 'IS_CHANGED' }), '/c')).toHaveLength(1);
  });

  it.each([0, 2])('flags NOT with %i children', (n) => {
    const conditions = Array.from({ length: n }, () => simple());
    expect(validateCyodaGoCondition({ type: 'group', operator: 'NOT', conditions }, '/c')).toEqual([
      expect.objectContaining({ path: '/c/conditions', message: expect.stringContaining('exactly one') }),
    ]);
  });

  it('flags a lowercase group operator', () => {
    expect(validateCyodaGoCondition({ type: 'group', operator: 'and', conditions: [] }, '/c')).toEqual([
      expect.objectContaining({ path: '/c/operator' }),
    ]);
  });

  it('flags an array condition without a trailing [*]', () => {
    expect(validateCyodaGoCondition({ type: 'array', jsonPath: '$.tags', operatorType: 'EQUALS', values: ['a'] }, '/c')).toEqual([
      expect.objectContaining({ path: '/c/jsonPath' }),
    ]);
  });

  it('validates the nested criterion of a function condition', () => {
    expect(validateCyodaGoCondition(
      { type: 'function', function: { name: 'f', criterion: simple({ jsonPath: 'x' }) } },
      '/c',
    )).toEqual([expect.objectContaining({ path: '/c/function/criterion/jsonPath' })]);
  });

  const fn = (over: Record<string, unknown> = {}) => ({ type: 'function', function: { name: 'f', ...over } });

  it('accepts function conditions inside AND, OR and NOT groups at any depth', () => {
    expect(validateCyodaGoCondition({
      type: 'group', operator: 'OR', conditions: [
        fn({ criterion: simple() }),
        { type: 'group', operator: 'NOT', conditions: [{ type: 'group', operator: 'AND', conditions: [fn()] }] },
      ],
    }, '/c')).toEqual([]);
  });

  it.each([
    ['no function object', { type: 'function' }, '/c/conditions/0/function'],
    ['a null function object', { type: 'function', function: null }, '/c/conditions/0/function'],
    ['no name', { type: 'function', function: {} }, '/c/conditions/0/function/name'],
    ['an empty name', fn({ name: '' }), '/c/conditions/0/function/name'],
  ])('flags a function condition with %s', (_case, condition, path) => {
    expect(validateCyodaGoCondition({ type: 'group', operator: 'AND', conditions: [condition] }, '/c')).toEqual([
      expect.objectContaining({ path }),
    ]);
  });

  it('flags a function condition in a pre-check, at any depth, at its own path', () => {
    const inner = { type: 'group', operator: 'OR', conditions: [simple(), fn()] };
    expect(validateCyodaGoCondition(
      { type: 'group', operator: 'AND', conditions: [simple(), fn({ criterion: inner })] },
      '/c',
    )).toEqual([
      expect.objectContaining({
        path: '/c/conditions/1/function/criterion/conditions/1',
        message: expect.stringContaining('pre-check'),
      }),
    ]);
  });

  it.each(['NONE', 'FIXED', '', undefined])('accepts the retry policy %j of a function criterion', (retryPolicy) => {
    expect(validateCyodaGoCondition(fn({ config: { retryPolicy } }), '/c')).toEqual([]);
  });

  it.each(['none', 'EXPONENTIAL'])('flags the retry policy %j of a function criterion', (retryPolicy) => {
    expect(validateCyodaGoCondition(fn({ config: { retryPolicy } }), '/c')).toEqual([
      expect.objectContaining({ path: '/c/function/config/retryPolicy' }),
    ]);
  });

  it.each([-1, 1.5])('flags a function criterion waiting %j ms', (responseTimeoutMs) => {
    expect(validateCyodaGoCondition(fn({ config: { responseTimeoutMs } }), '/c')).toEqual([
      expect.objectContaining({ path: '/c/function/config/responseTimeoutMs' }),
    ]);
  });

  it('flags an operator written under two names', () => {
    expect(validateCyodaGoCondition(simple({ operatorType: 'EQUALS' }), '/c')).toEqual([
      expect.objectContaining({ path: '/c/operatorType', message: expect.stringContaining('twice') }),
    ]);
  });

  it.each([
    ['no value', simple({ value: undefined }), '/c/value'],
    ['a null value', simple({ value: null }), '/c/value'],
    ['an array under EQUALS', simple({ value: [1, 2] }), '/c/value'],
    ['an object', simple({ value: { a: 1 } }), '/c/value'],
    ['a BETWEEN with one bound', simple({ operation: 'BETWEEN', value: [1] }), '/c/value'],
    ['a BETWEEN with a null bound', simple({ operation: 'BETWEEN', value: [1, null] }), '/c/value'],
    ['a BETWEEN with text', simple({ operation: 'BETWEEN', value: '1,2' }), '/c/value'],
  ])('flags %s', (_case, condition, path) => {
    expect(validateCyodaGoCondition(condition, '/c')).toEqual([expect.objectContaining({ path })]);
  });

  it('accepts IS_NULL without a value, and numbers kept as written', () => {
    expect(validateCyodaGoCondition(simple({ operation: 'IS_NULL', value: undefined }), '/c')).toEqual([]);
    expect(validateCyodaGoCondition(simple({ value: new ExactNumber('1.0') }), '/c')).toEqual([]);
    expect(validateCyodaGoCondition(
      simple({ operation: 'BETWEEN', value: [new ExactNumber('1.0'), new ExactNumber('12345678901234567890')] }),
      '/c',
    )).toEqual([]);
  });

  it('flags a lifecycle condition on a field cyoda-go does not know', () => {
    expect(validateCyodaGoCondition({ type: 'lifecycle', field: 'owner', operatorType: 'EQUALS', value: 'x' }, '/c')).toEqual([
      expect.objectContaining({ path: '/c/field' }),
    ]);
    expect(validateCyodaGoCondition({ type: 'lifecycle', field: 'previousTransition', operatorType: 'EQUALS', value: 'x' }, '/c')).toEqual([]);
  });

  it.each([
    ['no operator', { type: 'array', jsonPath: '$.t[*]', values: [1] }, '/c/operation'],
    ['no tested position', { type: 'array', jsonPath: '$.t[*]', operatorType: 'EQUALS', values: [null] }, '/c/values'],
    ['a [*] before the last one', { type: 'array', jsonPath: '$.a[*].t[*]', operatorType: 'EQUALS', values: [1] }, '/c/jsonPath'],
  ])('flags an array condition with %s', (_case, condition, path) => {
    expect(validateCyodaGoCondition(condition, '/c')).toEqual([expect.objectContaining({ path })]);
  });

  it('flags a condition that is no condition', () => {
    expect(validateCyodaGoCondition({ type: 'group', operator: 'AND', conditions: [null, { type: 'xor' }] }, '/c')).toEqual([
      expect.objectContaining({ path: '/c/conditions/0' }),
      expect.objectContaining({ path: '/c/conditions/1/type' }),
    ]);
  });
});
