import { describe, it, expect, vi, beforeEach } from 'vitest';
import { countByState } from './entityStats';

vi.mock('@cyoda/http-api-react', () => ({ axios: { post: vi.fn() } }));
const { axios } = await import('@cyoda/http-api-react');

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
