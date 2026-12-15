/**
 * Tests for Entities API
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as entitiesApi from './entities';
import { getEntityModelList } from './entities';
import axios from '../config/axios';

// Mock axios
vi.mock('../config/axios', () => ({
  default: {
    get: vi.fn(),
  },
}));

describe('Entities API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('extractCyodaEntityData', () => {
    it('should extract pure entity data from envelope', () => {
      const envelope = { type: 'ENTITY', data: { id: '123', name: 'Test' }, meta: { state: 'VALIDATED' } };
      const result = entitiesApi.extractCyodaEntityData(envelope);
      expect(result).toEqual({ id: '123', name: 'Test' });
    });

    it('should return the object as-is if not in envelope format', () => {
      const plain = { id: '123', name: 'Plain' };
      const result = entitiesApi.extractCyodaEntityData(plain);
      expect(result).toEqual(plain);
    });

    it('should return undefined for undefined input', () => {
      expect(entitiesApi.extractCyodaEntityData(undefined)).toBeUndefined();
    });
  });

  describe('extractCyodaEntityMeta', () => {
    it('should extract metadata from envelope', () => {
      const envelope = {
        type: 'ENTITY',
        data: { id: '123' },
        meta: { id: '123', state: 'VALIDATED', previousTransition: 'UPDATE', creationDate: '2026-01-01' },
      };
      const result = entitiesApi.extractCyodaEntityMeta(envelope);
      expect(result).toEqual({ id: '123', state: 'VALIDATED', previousTransition: 'UPDATE', creationDate: '2026-01-01' });
    });

    it('should return undefined when no meta field', () => {
      const plain = { id: '123', name: 'Test' };
      expect(entitiesApi.extractCyodaEntityMeta(plain)).toBeUndefined();
    });

    it('should return undefined for undefined input', () => {
      expect(entitiesApi.extractCyodaEntityMeta(undefined)).toBeUndefined();
    });
  });

  describe('getEntityModelList', () => {
    it('GETs /model/ and returns the array', async () => {
      const items = [
        { id: 'a', modelName: 'Customer', modelVersion: 1, currentState: 'LOCKED' },
        { id: 'b', modelName: 'Order', modelVersion: 2, currentState: 'LOCKED', modelUpdateDate: '2026-04-10T17:43:39.410939-07:00' },
      ];
      vi.mocked(axios.get).mockResolvedValueOnce({ data: items, status: 200, statusText: 'OK', headers: {}, config: {} as any });

      const response = await getEntityModelList();

      expect(axios.get).toHaveBeenCalledWith('/model/');
      expect(response.data).toEqual(items);
    });
  });
});

