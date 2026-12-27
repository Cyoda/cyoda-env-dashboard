import { describe, it, expect, vi, beforeEach } from 'vitest';
import { exportModel, loadSimpleView, validateData } from './models';
import axios from './axios';
import { ExactNumber, exactResponse } from './exactJson';

vi.mock('./axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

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

describe('exportModel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('asks for the format, muted, and returns the text', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: '{"model":{}}' });
    await expect(exportModel({ entityName: 'Purchase Order/x', modelVersion: 12 }, 'JSON_SCHEMA')).resolves.toBe('{"model":{}}');
    expect(axios.get).toHaveBeenCalledWith('/model/export/JSON_SCHEMA/Purchase%20Order%2Fx/12', expect.objectContaining({ muteErrors: true }));
  });

  it('leaves an answer as sent, and reads the problem of a failed call', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: '' });
    await exportModel({ entityName: 'Order', modelVersion: 1 }, 'SIMPLE_VIEW');
    const { transformResponse } = vi.mocked(axios.get).mock.calls[0][1] as unknown as {
      transformResponse(text: unknown, headers: unknown, status: number): unknown;
    };
    expect(transformResponse('{"10":1.0,"9":1}', {}, 200)).toBe('{"10":1.0,"9":1}');
    expect(transformResponse('{"detail":"MODEL_NOT_FOUND"}', {}, 404)).toEqual({ detail: 'MODEL_NOT_FOUND' });
    expect(transformResponse('<html>', {}, 502)).toBe('<html>');
  });
});

describe('validateData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('posts the data, muted, every digit kept, and tells whether it fits', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: { success: true, message: 'ok' } });
    const data = { big: new ExactNumber('12345678901234567890'), price: new ExactNumber('532.50') };
    await expect(validateData({ entityName: 'Purchase Order', modelVersion: 2 }, data)).resolves.toEqual({ fits: true, message: 'ok' });
    const [url, body, config] = vi.mocked(axios.post).mock.calls[0];
    expect(url).toBe('/model/validate/Purchase%20Order/2');
    expect(JSON.stringify(body)).toBe('{"big":12345678901234567890,"price":532.50}');
    expect(config).toEqual(expect.objectContaining({ muteErrors: true }));
  });

  it('gives cyoda-go\'s text when the data does not fit', async () => {
    const message = 'Validation failed: zz: unexpected field not present in model';
    vi.mocked(axios.post).mockResolvedValue({ data: { success: false, message } });
    await expect(validateData({ entityName: 'Order', modelVersion: 1 }, { zz: 1 })).resolves.toEqual({ fits: false, message });
  });

  it('does not take an answer without success: true for a fit', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: {} });
    await expect(validateData({ entityName: 'Order', modelVersion: 1 }, {})).resolves.toEqual({ fits: false, message: '' });
  });

  it('fails when the call fails', async () => {
    vi.mocked(axios.post).mockRejectedValue(new Error('offline'));
    await expect(validateData({ entityName: 'Order', modelVersion: 1 }, {})).rejects.toThrow('offline');
  });
});
