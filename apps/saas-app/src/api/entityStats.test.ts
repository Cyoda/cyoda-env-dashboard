import { describe, it, expect, vi, beforeEach } from 'vitest';
import { countByState, countKey, countMatching, loadEntityCounts } from './entityStats';

vi.mock('./axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
const { default: axios } = await import('./axios');

describe('countByState', () => {
  beforeEach(() => vi.clearAllMocks());
  const model = { entityName: 'Purchase Order', modelVersion: 2 };

  it('asks cyoda-go for the entities matching a condition, grouped by state', async () => {
    const condition = { type: 'simple', jsonPath: '$.k', operatorType: 'EQUALS', value: 1 };
    vi.mocked(axios.post).mockResolvedValueOnce({
      data: [
        { groupKey: [{ path: 'state', value: 'Open' }], count: 3 },
        { groupKey: [{ path: 'state', value: 'Done' }], count: 1 },
      ],
    });
    expect(await countByState(model, condition)).toEqual({ Open: 3, Done: 1 });
    expect(axios.post).toHaveBeenCalledWith(
      '/entity/stats/Purchase%20Order/2/query',
      { groupBy: ['state'], condition },
      expect.objectContaining({ muteErrors: true }),
    );
  });

  it('leaves the condition out to count every entity, as cyoda-go refuses a null one', async () => {
    vi.mocked(axios.post).mockResolvedValueOnce({ data: [] });
    expect(await countByState(model, undefined)).toEqual({});
    expect(vi.mocked(axios.post).mock.calls[0][1]).toEqual({ groupBy: ['state'] });
  });

  it('refuses an answer it cannot read', async () => {
    vi.mocked(axios.post).mockResolvedValueOnce({ data: { count: 3 } });
    await expect(countByState(model, undefined)).rejects.toThrow('cyoda-go answered the count in a form the dashboard cannot read');
  });

  it('passes on a failed count', async () => {
    vi.mocked(axios.post).mockRejectedValueOnce(new Error('Network Error'));
    await expect(countByState(model, undefined)).rejects.toThrow('Network Error');
  });
});

describe('countMatching', () => {
  beforeEach(() => vi.clearAllMocks());
  const model = { entityName: 'shipment', modelVersion: 1 };

  it('adds up the entities of every state', async () => {
    const condition = { type: 'group', operator: 'AND', conditions: [] };
    vi.mocked(axios.post).mockResolvedValueOnce({
      data: [
        { groupKey: [{ path: 'state', value: 'BOOKED' }], count: 1200 },
        { groupKey: [{ path: 'state', value: 'SENT' }], count: 4 },
      ],
    });
    expect(await countMatching(model, condition)).toBe(1204);
    expect(vi.mocked(axios.post).mock.calls[0][1]).toEqual({ groupBy: ['state'], condition });
  });

  it('is 0 when nothing matches', async () => {
    vi.mocked(axios.post).mockResolvedValueOnce({ data: [] });
    expect(await countMatching(model, { type: 'group', operator: 'AND', conditions: [] })).toBe(0);
  });
});

describe('loadEntityCounts', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the number of entities of every model in one call', async () => {
    vi.mocked(axios.get).mockResolvedValueOnce({
      data: [
        { modelName: 'Order', modelVersion: 1, count: 42 },
        { modelName: 'Order', modelVersion: 2, count: 7 },
        { modelName: '__proto__', modelVersion: 1, count: 3 },
      ],
    });
    const counts = await loadEntityCounts();
    expect(axios.get).toHaveBeenCalledWith('/entity/stats', expect.objectContaining({ muteErrors: true }));
    expect(counts.get(countKey({ entityName: 'Order', modelVersion: 1 }))).toBe(42);
    expect(counts.get(countKey({ entityName: 'Order', modelVersion: 2 }))).toBe(7);
    expect(counts.get(countKey({ entityName: '__proto__', modelVersion: 1 }))).toBe(3);
    expect(counts.get(countKey({ entityName: 'Other', modelVersion: 1 }))).toBeUndefined();
  });

  it.each([{ count: 3 }, [{ modelName: 'Order', modelVersion: 1 }], [null], '<html>'])('refuses an answer it cannot read: %j', async (data) => {
    vi.mocked(axios.get).mockResolvedValueOnce({ data });
    await expect(loadEntityCounts()).rejects.toThrow('cyoda-go answered the count in a form the dashboard cannot read');
  });
});
