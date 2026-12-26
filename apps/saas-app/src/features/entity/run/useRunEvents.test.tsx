import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const gateway = { loadAuditEvents: vi.fn() };
vi.mock('../../../api/instances', () => ({ getInstancesGateway: () => gateway }));

import { useRunEvents } from './useRunEvents';

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const event = (eventId: string) => ({ eventId });

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe('useRunEvents', () => {
  it('loads every event of the transaction, page after page', async () => {
    gateway.loadAuditEvents
      .mockResolvedValueOnce({ items: [event('3'), event('2')], hasNext: true, nextCursor: 'c' })
      .mockResolvedValueOnce({ items: [event('1')], hasNext: false });
    const { result } = renderHook(() => useRunEvents('e1', 'a'), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([event('3'), event('2'), event('1')]));
    const asked = { eventType: 'StateMachine', transactionId: 'a', limit: 1000, muteErrors: true };
    expect(gateway.loadAuditEvents.mock.calls).toEqual([
      ['e1', { ...asked, cursor: undefined }],
      ['e1', { ...asked, cursor: 'c' }],
    ]);
  });

  it('asks nothing without a transaction', () => {
    const { result } = renderHook(() => useRunEvents('e1', undefined), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(gateway.loadAuditEvents).not.toHaveBeenCalled();
  });

  it('never has the events of the transaction before', async () => {
    let answer: (page: unknown) => void = () => undefined;
    gateway.loadAuditEvents
      .mockResolvedValueOnce({ items: [event('a')], hasNext: false })
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const { result, rerender } = renderHook(({ tx }) => useRunEvents('e1', tx), { wrapper, initialProps: { tx: 'a' } });
    await waitFor(() => expect(result.current.data).toEqual([event('a')]));
    rerender({ tx: 'b' });
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(gateway.loadAuditEvents).toHaveBeenCalledTimes(2));
    answer({ items: [event('b')], hasNext: false });
    await waitFor(() => expect(result.current.data).toEqual([event('b')]));
  });
});
