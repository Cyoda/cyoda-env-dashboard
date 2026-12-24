import { describe, expect, it } from 'vitest';
import { readSort, sortable, sortParam } from './sort';

describe('sort', () => {
  it('offers the meta fields of the list and data paths without a list', () => {
    for (const path of ['@id', '@state', '@creationDate', '@lastUpdateTime', '$.amount', '$.customer.address.city', '$.a_b-c']) {
      expect(sortable(path), path).toBe(true);
    }
    for (const path of ['$.legs[*].mode', '$.legs[0].mode', '$', '@transactionId', 'amount', '$.a b', '$..a']) {
      expect(sortable(path), path).toBe(false);
    }
  });

  it('writes and reads the parameter of cyoda-go', () => {
    expect(sortParam({ path: '@creationDate', order: 'desc' })).toBe('@creationDate:desc');
    expect(readSort('@creationDate:desc')).toEqual({ path: '@creationDate', order: 'desc' });
    expect(readSort('$.customer.address.city:asc')).toEqual({ path: '$.customer.address.city', order: 'asc' });
  });

  it.each([[undefined], [3], [''], ['@creationDate'], ['@creationDate:up'], ['$.legs[*].mode:asc'], ['@transactionId:asc']])(
    'reads nothing from %s',
    (value) => {
      expect(readSort(value)).toBeUndefined();
    },
  );
});
