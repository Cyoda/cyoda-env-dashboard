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
    const { result } = renderHook(() => useRunEvents('e1', ['a']), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([event('3'), event('2'), event('1')]));
    const asked = { eventType: 'StateMachine', transactionId: 'a', limit: 1000, muteErrors: true };
    expect(gateway.loadAuditEvents.mock.calls).toEqual([
      ['e1', { ...asked, cursor: undefined }],
      ['e1', { ...asked, cursor: 'c' }],
    ]);
  });

  it('asks nothing without a transaction', () => {
    const { result } = renderHook(() => useRunEvents('e1', []), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(gateway.loadAuditEvents).not.toHaveBeenCalled();
  });

  it('does not take the events of the whole entity for those of a run without a transaction', () => {
    client.setQueryData(['entity', 'e1', 'events'], { items: [event('1')], cut: false });
    const { result } = renderHook(() => useRunEvents('e1', []), { wrapper });
    expect(result.current.data).toBeUndefined();
  });

  it('puts the events of a run in several transactions in the order of their times', async () => {
    const at = (eventId: string, utcTime: string) => ({ eventId, utcTime: `2026-12-26T23:10:${utcTime}Z` });
    const answers: Record<string, unknown[]> = {
      // As cyoda-go writes them, without the zeros at the end; the finish of the run is in the first transaction.
      a: [at('finish', '26.092644'), at('go', '24.97')],
      b: [at('last', '26.092639'), at('next', '26.09'), at('pause', '24.97')],
    };
    gateway.loadAuditEvents.mockImplementation(async (_id: string, o: { transactionId: string }) => ({ items: answers[o.transactionId], hasNext: false }));
    const { result } = renderHook(() => useRunEvents('e1', ['a', 'b']), { wrapper });
    await waitFor(() => expect(result.current.data?.map((e) => e.eventId)).toEqual(['finish', 'last', 'next', 'pause', 'go']));
  });

  it('never has the events of the transaction before', async () => {
    let answer: (page: unknown) => void = () => undefined;
    gateway.loadAuditEvents
      .mockResolvedValueOnce({ items: [event('a')], hasNext: false })
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const { result, rerender } = renderHook(({ tx }) => useRunEvents('e1', [tx]), { wrapper, initialProps: { tx: 'a' } });
    await waitFor(() => expect(result.current.data).toEqual([event('a')]));
    rerender({ tx: 'b' });
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(gateway.loadAuditEvents).toHaveBeenCalledTimes(2));
    answer({ items: [event('b')], hasNext: false });
    await waitFor(() => expect(result.current.data).toEqual([event('b')]));
  });
});
