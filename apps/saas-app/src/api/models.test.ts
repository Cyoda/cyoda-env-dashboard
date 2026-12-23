import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadSimpleView } from './models';
import axios from './axios';
import { exactResponse } from './exactJson';

vi.mock('./axios', () => ({ default: { get: vi.fn() } }));

describe('loadSimpleView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('asks for the SIMPLE_VIEW export, muted and with exact numbers, and returns the data', async () => {
    const data = { currentState: 'x' };
    vi.mocked(axios.get).mockResolvedValue({ data });
    await expect(loadSimpleView({ entityName: 'Order', modelVersion: 3 })).resolves.toBe(data);
    expect(axios.get).toHaveBeenCalledWith(
      '/model/export/SIMPLE_VIEW/Order/3',
      expect.objectContaining({ muteErrors: true, transformResponse: exactResponse.transformResponse }),
    );
  });

  it('encodes a name with a space', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: {} });
    await loadSimpleView({ entityName: 'Purchase Order/x', modelVersion: 12 });
    expect(vi.mocked(axios.get).mock.calls[0][0]).toBe('/model/export/SIMPLE_VIEW/Purchase%20Order%2Fx/12');
  });
});
