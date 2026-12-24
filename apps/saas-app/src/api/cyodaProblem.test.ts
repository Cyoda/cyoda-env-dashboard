import { describe, it, expect } from 'vitest';
import { AxiosError } from 'axios';
import { problemOf, isStale } from './cyodaProblem';

function axiosError(status: number, errorCode?: string, detail = 'boom') {
  const data = { status, detail, ...(errorCode ? { properties: { errorCode } } : {}) };
  return new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status, data, statusText: '', headers: {}, config: {} as never,
  });
}

describe('isStale', () => {
  it.each([
    [412, 'ENTITY_MODIFIED', true],
    [412, undefined, true],
    [409, 'CONFLICT', true],
    [409, 'UNIQUE_VIOLATION', false],
    [409, 'COMMIT_IN_JOINED_TRANSACTION', false],
    [400, 'VALIDATION_FAILED', false],
  ])('%i %s is stale: %s', (status, code, stale) => {
    expect(isStale(axiosError(status, code))).toBe(stale);
  });

  it('is false for an error that is not from axios', () => {
    expect(isStale(new Error('x'))).toBe(false);
    expect(isStale(undefined)).toBe(false);
  });
});

describe('problemOf', () => {
  it('reads status, errorCode and detail from the problem body', () => {
    expect(problemOf(axiosError(409, 'CONFLICT', 'changed'))).toEqual({ status: 409, code: 'CONFLICT', detail: 'changed' });
  });

  it('reads the field path cyoda-go names', () => {
    const data = { status: 400, detail: 'bad', properties: { errorCode: 'INCOMPATIBLE_TYPE', fieldPath: 'legs[0].m' } };
    const error = new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 400, data, statusText: '', headers: {}, config: {} as never,
    });
    expect(problemOf(error)).toEqual({ status: 400, code: 'INCOMPATIBLE_TYPE', detail: 'bad', fieldPath: 'legs[0].m' });
  });

  it('gives only the message of a plain error', () => {
    expect(problemOf(new Error('offline'))).toEqual({ status: undefined, code: undefined, detail: 'offline' });
  });

  it('gives nothing for anything else', () => {
    expect(problemOf('x')).toEqual({ status: undefined, code: undefined, detail: undefined });
  });
});
