import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useSession } from '../useSession';
import { SESSION_QUERY_KEY } from '../session';

const fetchMock = vi.fn();

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useSession', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('loads the session, and reports a failure as isError', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ environmentName: 'sandbox', provider: { displayName: 'Z' } }) });
    const ok = renderHook(() => useSession(), { wrapper: wrapper(new QueryClient()) });
    await waitFor(() => expect(ok.result.current.session?.environmentName).toBe('sandbox'));

    fetchMock.mockRejectedValueOnce(new Error('down'));
    const failed = renderHook(() => useSession(), { wrapper: wrapper(new QueryClient()) });
    await waitFor(() => expect(failed.result.current.isError).toBe(true));
  });

  it('asks again when fresh, even with a cached answer, and is loading meanwhile', async () => {
    const client = new QueryClient();
    client.setQueryData(SESSION_QUERY_KEY, { environmentName: 'old', provider: { displayName: 'Z' }, person: { id: '1', displayName: 'Ada' } });
    let resolve!: (value: unknown) => void;
    fetchMock.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const { result } = renderHook(() => useSession({ fresh: true }), { wrapper: wrapper(client) });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(result.current.isLoading).toBe(true);
    resolve({ ok: true, status: 200, json: async () => ({ environmentName: 'new', provider: { displayName: 'Z' } }) });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.session?.person).toBeUndefined();
  });
});
