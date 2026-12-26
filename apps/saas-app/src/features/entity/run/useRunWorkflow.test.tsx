import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, type UseQueryResult } from '@tanstack/react-query';
import type { AuditEvent } from '../../../api/instances';

const gateway = { listWorkflows: vi.fn(), loadWorkflow: vi.fn() };
vi.mock('../../../api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/workflows')>()),
  getWorkflowGateway: () => gateway,
}));

import { WorkflowNotFoundError } from '../../../api/workflows/errors';
import { useRunWorkflow } from './useRunWorkflow';

type Events = UseQueryResult<AuditEvent[]>;
const refetch = vi.fn();
const query = (more: object) => ({ data: undefined, isPending: false, isError: false, isSuccess: false, fetchStatus: 'idle', refetch, ...more }) as unknown as Events;
const loaded = (...names: string[]) =>
  query({ isSuccess: true, data: names.map((workflowName) => ({ eventType: 'WORKFLOW_FOUND', data: { workflowName } })) });
const loading = query({ isPending: true, fetchStatus: 'fetching' });
const failed = query({ isError: true });
const notAsked = query({ isPending: true, fetchStatus: 'idle' });

const REF = { entityName: 'Order', modelVersion: 2 };
const doc = (name: string) => ({ version: '1.0', name, initialState: 'A', states: { A: {} } });

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const start = (args: Partial<Parameters<typeof useRunWorkflow>[0]>) =>
  renderHook(() => useRunWorkflow({ ref: REF, refKnown: true, runEvents: loaded(), events: loaded(), ...args }), { wrapper }).result;

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  gateway.listWorkflows.mockResolvedValue([{ name: 'first', active: true }]);
  gateway.loadWorkflow.mockImplementation(async (_ref: unknown, name: string) => doc(name));
});

describe('useRunWorkflow', () => {
  it('draws the workflow the events of the run name', async () => {
    const result = start({ runEvents: loaded('run'), events: loading });
    await waitFor(() => expect(result.current).toEqual({ kind: 'ready', doc: doc('run') }));
    expect(gateway.loadWorkflow).toHaveBeenCalledWith(REF, 'run');
  });

  it.each([['name none', loaded()], ['could not be loaded', failed], ['were not asked for', notAsked]])(
    'else the one the events of the entity name: those of the run %s',
    async (_what, runEvents) => {
      const result = start({ runEvents, events: loaded('entity') });
      await waitFor(() => expect(result.current).toEqual({ kind: 'ready', doc: doc('entity') }));
      expect(gateway.listWorkflows).not.toHaveBeenCalled();
    },
  );

  it('else one of the model, and says that it is a guess', async () => {
    const result = start({});
    await waitFor(() => expect(result.current).toEqual({ kind: 'ready', doc: doc('first'), notice: 'guessed' }));
  });

  it('says that it guesses without the events', async () => {
    const result = start({ runEvents: failed, events: failed });
    await waitFor(() => expect(result.current).toEqual({ kind: 'ready', doc: doc('first'), notice: 'guessed without events' }));
  });

  it('waits for the events and for the model', () => {
    expect(start({ runEvents: loading, events: loaded('entity') }).current).toEqual({ kind: 'loading' });
    expect(start({ events: loading }).current).toEqual({ kind: 'loading' });
    expect(start({ ref: undefined, refKnown: false }).current).toEqual({ kind: 'loading' });
    expect(gateway.listWorkflows).not.toHaveBeenCalled();
  });

  it('says when the model no longer has the workflow, and draws no other', async () => {
    gateway.loadWorkflow.mockRejectedValue(new WorkflowNotFoundError('Order', 2, 'run'));
    const result = start({ runEvents: loaded('run') });
    await waitFor(() => expect(result.current).toEqual({ kind: 'gone', name: 'run' }));
  });

  it('says when the workflow cannot be loaded, and asks again', async () => {
    gateway.loadWorkflow.mockRejectedValueOnce(new Error('down'));
    const result = start({ runEvents: loaded('run') });
    await waitFor(() => expect(result.current).toMatchObject({ kind: 'failed', what: 'workflow', name: 'run' }));
    act(() => { if (result.current.kind === 'failed') result.current.retry(); });
    await waitFor(() => expect(result.current).toEqual({ kind: 'ready', doc: doc('run') }));
  });

  it('keeps the workflow it has when loading it again fails', async () => {
    const result = start({ runEvents: loaded('run') });
    await waitFor(() => expect(result.current).toMatchObject({ kind: 'ready' }));
    gateway.loadWorkflow.mockRejectedValue(new Error('down'));
    await act(async () => {
      await client.refetchQueries();
      // React Query tells its observers in a later task.
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(gateway.loadWorkflow).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual({ kind: 'ready', doc: doc('run') });
  });

  it('says when the workflows of the model cannot be loaded, and asks again', async () => {
    gateway.listWorkflows.mockRejectedValueOnce(new Error('down'));
    const result = start({});
    await waitFor(() => expect(result.current).toMatchObject({ kind: 'failed', what: 'workflows' }));
    act(() => { if (result.current.kind === 'failed') result.current.retry(); });
    await waitFor(() => expect(result.current).toMatchObject({ kind: 'ready', doc: doc('first') }));
  });

  it('says that the events failed when there is nothing to guess from, and asks for them again', async () => {
    gateway.listWorkflows.mockResolvedValue([]);
    const result = start({ runEvents: failed, events: failed });
    await waitFor(() => expect(result.current).toMatchObject({ kind: 'failed', what: 'events' }));
    act(() => { if (result.current.kind === 'failed') result.current.retry(); });
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it('says when the model has no workflow, and when the entity names no model', async () => {
    gateway.listWorkflows.mockResolvedValue([]);
    const none = start({});
    await waitFor(() => expect(none.current).toEqual({ kind: 'none' }));
    expect(start({ ref: undefined }).current).toEqual({ kind: 'no model' });
  });
});
