import { describe, it, expect } from 'vitest';
import { TooManyEntityIdsError } from './errors';

describe('instances gateway errors', () => {
  it('TooManyEntityIdsError names the number of ids and the limit', () => {
    const err = new TooManyEntityIdsError(101);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('TooManyEntityIdsError');
    expect(err).toMatchObject({ count: 101, limit: 100 });
    expect(err.message).toContain('101 (limit: 100)');
  });
});
