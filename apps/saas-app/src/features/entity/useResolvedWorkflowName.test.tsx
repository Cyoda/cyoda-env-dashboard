import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const gateway = { listWorkflows: vi.fn() };
vi.mock('../../api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/workflows')>()),
  getWorkflowGateway: () => gateway,
}));

import { useResolvedWorkflowName } from './useResolvedWorkflowName';

const REF = { entityName: 'Order', modelVersion: 2 };
let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe('useResolvedWorkflowName', () => {
  it('takes the workflow the events name, and asks nothing', () => {
    const { result } = renderHook(() => useResolvedWorkflowName(REF, 'named'), { wrapper });
    expect(result.current).toMatchObject({ workflowName: 'named', isLoading: false, isError: false });
    expect(gateway.listWorkflows).not.toHaveBeenCalled();
  });

  it('asks nothing without a model', () => {
    const { result } = renderHook(() => useResolvedWorkflowName(null, undefined), { wrapper });
    expect(result.current.workflowName).toBeUndefined();
    expect(gateway.listWorkflows).not.toHaveBeenCalled();
  });

  it('takes the first active workflow of the model, else the first, else none', async () => {
    gateway.listWorkflows.mockResolvedValue([
      { name: 'old', active: false },
      { name: 'live', active: true },
    ]);
    const active = renderHook(() => useResolvedWorkflowName(REF, undefined), { wrapper });
    expect(active.result.current.isLoading).toBe(true);
    await waitFor(() => expect(active.result.current.workflowName).toBe('live'));
    expect(gateway.listWorkflows).toHaveBeenCalledWith(REF);

    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    gateway.listWorkflows.mockResolvedValue([{ name: 'a', active: false }, { name: 'b', active: false }]);
    const first = renderHook(() => useResolvedWorkflowName(REF, ''), { wrapper });
    await waitFor(() => expect(first.result.current.workflowName).toBe('a'));

    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    gateway.listWorkflows.mockResolvedValue([]);
    const none = renderHook(() => useResolvedWorkflowName(REF, undefined), { wrapper });
    await waitFor(() => expect(none.result.current.isLoading).toBe(false));
    expect(none.result.current).toMatchObject({ workflowName: undefined, isError: false });
  });

  it('says when the workflows cannot be listed, and asks again', async () => {
    gateway.listWorkflows.mockRejectedValueOnce(new Error('down'));
    const { result } = renderHook(() => useResolvedWorkflowName(REF, undefined), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    gateway.listWorkflows.mockResolvedValue([{ name: 'live', active: true }]);
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.workflowName).toBe('live'));
  });
});
