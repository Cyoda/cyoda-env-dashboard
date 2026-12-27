import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AuditEvent, EntityChange } from '../../api/instances';
import split from './lib/splitRun.fixture.json';
import { versionLabel, type Version } from './lib/versions';

const gateway = {
  load: vi.fn(),
  loadChanges: vi.fn(),
  loadAuditEvents: vi.fn(),
};
vi.mock('../../api/instances', () => ({ getInstancesGateway: () => gateway }));

// The workflows tell a loopback from a named transition; none here.
vi.mock('../../api/workflows/HttpWorkflowGateway', async (orig) => ({
  ...(await orig<typeof import('../../api/workflows/HttpWorkflowGateway')>()),
  readStoredWorkflows: async () => [],
}));

const sandbox = { loadSimpleView: vi.fn() };
vi.mock('../../api/models', () => ({ loadSimpleView: (...a: unknown[]) => sandbox.loadSimpleView(...a) }));

import { useEntity, useVersionData } from './useEntity';

const T = '2026-01-01T10:00:00Z';
const change = (tx: string, changeType: EntityChange['changeType'] = 'UPDATE'): EntityChange => ({
  transactionId: tx, timestamp: T, user: 'u', changeType,
});
const event = (tx: string, eventType: string, data: unknown): AuditEvent => ({
  auditEventType: 'StateMachine', severity: 'INFO', utcTime: T, transactionId: tx, eventType, data,
});
const envelope = (tx: string, data: Record<string, unknown> = { n: 1 }, extra: Record<string, unknown> = {}) => ({
  data, meta: { transactionId: tx, state: 'S', modelKey: { name: 'order', version: 1 }, ...extra },
});

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  gateway.loadAuditEvents.mockResolvedValue({ items: [], hasNext: false });
  gateway.loadChanges.mockResolvedValue([change('b'), change('a', 'CREATE')]);
  gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => envelope(o?.transactionId ?? 'b'));
  sandbox.loadSimpleView.mockRejectedValue(new Error('no model'));
});

describe('useEntity', () => {
  it('loads latest and changes muted and builds versions', async () => {
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.versions.length).toBe(2));
    expect(gateway.load).toHaveBeenCalledWith('e1', { muteErrors: true });
    expect(gateway.loadChanges).toHaveBeenCalledWith('e1', { muteErrors: true });
    expect(result.current.latest.data?.meta?.transactionId).toBe('b');
    expect(result.current.versionsFailed).toBe(false);
  });

  it('reads the audit with StateMachine events, 1000 at a time, at most 10 pages', async () => {
    gateway.loadAuditEvents.mockImplementation(async () => ({ items: [], hasNext: true, nextCursor: 'next' }));
    renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(gateway.loadAuditEvents).toHaveBeenCalledTimes(10));
    expect(gateway.loadAuditEvents).toHaveBeenNthCalledWith(1, 'e1', { eventType: 'StateMachine', limit: 1000, cursor: undefined, muteErrors: true });
    expect(gateway.loadAuditEvents).toHaveBeenNthCalledWith(2, 'e1', { eventType: 'StateMachine', limit: 1000, cursor: 'next', muteErrors: true });
    await new Promise((r) => setTimeout(r, 30));
    expect(gateway.loadAuditEvents).toHaveBeenCalledTimes(10);
  });

  it('shows each version of a run that saved the entity on the way as it was', async () => {
    const recorded = split.cases['two transitions, startNewTxOnDispatch false'];
    gateway.loadChanges.mockResolvedValue(recorded.changes);
    gateway.loadAuditEvents.mockResolvedValue({ items: recorded.events, hasNext: false });
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.versions.map((v) => `${v.state} ${versionLabel(v)}`)).toEqual([
      'A Created', 'A go', 'B go, continued', 'D go, continued: next, last', 'D loopback',
    ]));
  });

  it('says whether there are more events than it loads', async () => {
    gateway.loadAuditEvents.mockImplementation(async () => ({ items: [event('b', 'X', {})], hasNext: true, nextCursor: 'next' }));
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.events.data).toHaveLength(10));
    expect(result.current.eventsCut).toBe(true);
    // Not when the last page it loads is the last there is.
    let page = 0;
    gateway.loadAuditEvents.mockImplementation(async () => ({ items: [], hasNext: ++page < 10, nextCursor: 'next' }));
    const { result: whole } = renderHook(() => useEntity('e2'), { wrapper });
    await waitFor(() => expect(whole.current.events.isSuccess).toBe(true));
    expect(page).toBe(10);
    expect(whole.current.eventsCut).toBe(false);
  });

  it('takes states from the audit', async () => {
    gateway.loadAuditEvents.mockResolvedValue({ items: [event('b', 'STATE_MACHINE_FINISH', { state: 'DONE' })], hasNext: false });
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.versions[1]?.state).toBe('DONE'));
  });

  it('keeps the versions complete when the audit fails', async () => {
    gateway.loadAuditEvents.mockRejectedValue(new Error('x'));
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.auditFailed).toBe(true));
    expect(result.current.versions.map((v) => v.transactionId)).toEqual(['a', 'b']);
    expect(result.current.versions.every((v) => v.state === undefined)).toBe(true);
  });

  it('reports failed changes and retries them', async () => {
    gateway.loadChanges.mockRejectedValueOnce(new Error('x'));
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.versionsFailed).toBe(true));
    act(() => result.current.retryVersions());
    await waitFor(() => expect(result.current.versions.length).toBe(2));
    expect(result.current.versionsFailed).toBe(false);
  });

  it('asks for no model while the entity names none', async () => {
    gateway.load.mockResolvedValue({ data: { n: 1 }, meta: { transactionId: 'b', state: 'S' } });
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.latest.isSuccess).toBe(true));
    expect(result.current.ref).toBeUndefined();
    expect(sandbox.loadSimpleView).not.toHaveBeenCalled();
  });

  it('takes the model the entity names in meta.modelKey', async () => {
    gateway.load.mockResolvedValue(envelope('b', { n: 1 }, { modelKey: { name: 'order', version: 3 } }));
    sandbox.loadSimpleView.mockResolvedValue({});
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.ref).toEqual({ entityName: 'order', modelVersion: 3 }));
    await waitFor(() => expect(sandbox.loadSimpleView).toHaveBeenCalledWith({ entityName: 'order', modelVersion: 3 }));
  });

  it('leaves model.isError when the model does not load, without throwing', async () => {
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.model.isError).toBe(true));
  });

  it('opens the last version of a deleted entity', async () => {
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === undefined) throw { response: { status: 404 } };
      return envelope(o.transactionId);
    });
    gateway.loadChanges.mockResolvedValue([change('', 'DELETE'), change('b'), change('a', 'CREATE')]);
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.latest.data?.meta?.transactionId).toBe('b'));
    expect(gateway.load).toHaveBeenCalledWith('e1', { transactionId: 'b', muteErrors: true });
    await waitFor(() => expect(result.current.deleted).toMatchObject({ kind: 'deleted', number: 3 }));
  });

  it('keeps a 404 an error when nothing was deleted', async () => {
    gateway.load.mockRejectedValue({ response: { status: 404 } });
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.latest.isError).toBe(true));
    expect(result.current.deleted).toBeUndefined();
  });

  it('keeps the 404 when the versions of a deleted entity cannot be read either', async () => {
    gateway.load.mockRejectedValue({ response: { status: 404 } });
    gateway.loadChanges.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.latest.isError).toBe(true));
    expect(result.current.latest.error).toEqual({ response: { status: 404 } });
  });

  it('tries a 404 once only, other failures as often as the app does', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0 } } });
    gateway.load.mockRejectedValue({ response: { status: 404 } });
    gateway.loadChanges.mockResolvedValue([change('b'), change('a', 'CREATE')]);
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.latest.isError).toBe(true));
    expect(gateway.load).toHaveBeenCalledTimes(1);

    // The model the entity names, not found.
    gateway.load.mockReset().mockResolvedValue(envelope('b'));
    sandbox.loadSimpleView.mockRejectedValue({ response: { status: 404 } });
    const found = renderHook(() => useEntity('e3'), { wrapper });
    await waitFor(() => expect(found.result.current.model.isError).toBe(true));
    expect(sandbox.loadSimpleView).toHaveBeenCalledTimes(1);

    gateway.load.mockReset().mockRejectedValue({ response: { status: 500 } });
    const again = renderHook(() => useEntity('e2'), { wrapper });
    await waitFor(() => expect(again.result.current.latest.isError).toBe(true));
    expect(gateway.load).toHaveBeenCalledTimes(2);
  });

  it('asks for the model only once the entity is there: an address names no model', async () => {
    let answer: (value: unknown) => void = () => {};
    gateway.load.mockReturnValue(new Promise((r) => (answer = r)));
    sandbox.loadSimpleView.mockResolvedValue({});
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    expect(result.current.ref).toBeUndefined();
    await new Promise((r) => setTimeout(r, 30));
    expect(sandbox.loadSimpleView).not.toHaveBeenCalled();
    act(() => answer(envelope('b', { n: 1 }, { modelKey: { name: 'order', version: 3 } })));
    await waitFor(() => expect(result.current.ref).toEqual({ entityName: 'order', modelVersion: 3 }));
    await waitFor(() => expect(sandbox.loadSimpleView).toHaveBeenCalledWith({ entityName: 'order', modelVersion: 3 }));
  });

  it('reads latest again once when the changes name a newer version', async () => {
    gateway.load.mockResolvedValueOnce(envelope('a')).mockResolvedValue(envelope('b'));
    const { result } = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(result.current.latest.data?.meta?.transactionId).toBe('b'));
    expect(gateway.load).toHaveBeenCalledTimes(2);
    await new Promise((r) => setTimeout(r, 30));
    expect(gateway.load).toHaveBeenCalledTimes(2);
  });

  it('reads latest and changes afresh on every open (staleTime 0)', async () => {
    const first = renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(first.result.current.versions.length).toBe(2));
    first.unmount();
    const before = gateway.loadChanges.mock.calls.length;
    renderHook(() => useEntity('e1'), { wrapper });
    await waitFor(() => expect(gateway.loadChanges.mock.calls.length).toBe(before + 1));
  });
});

function versions(n: number, deletedLast = false): Version[] {
  const list: Version[] = Array.from({ length: n }, (_, i) => ({
    number: i + 1, transactionId: `t${i + 1}`, time: T, kind: i === 0 ? 'created' : 'saved', transitions: [],
  }));
  if (deletedLast) list.push({ number: n + 1, time: T, kind: 'deleted', transitions: [] });
  return list;
}

describe('useVersionData', () => {
  it('does nothing while not wanted', async () => {
    const vs = versions(5);
    renderHook(() => useVersionData('e1', vs, false), { wrapper });
    await new Promise((r) => setTimeout(r, 30));
    expect(gateway.load).not.toHaveBeenCalled();
  });

  it('loads the newest 50 and one more, 4 at a time', async () => {
    const vs = versions(120);
    let running = 0;
    let most = 0;
    gateway.load.mockImplementation(async (_id: string, o: { transactionId: string }) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
      return envelope(o.transactionId, { n: Number(o.transactionId.slice(1)) });
    });
    const { result } = renderHook(() => useVersionData('e1', vs, true), { wrapper });
    await waitFor(() => expect(result.current.loaded.size).toBe(51), { timeout: 4000 });
    expect(most).toBeLessThanOrEqual(4);
    expect(most).toBeGreaterThan(1);
    expect(result.current.older).toBe(69);
    expect(result.current.loaded.has('t120')).toBe(true);
    expect(result.current.loaded.has('t70')).toBe(true);
    expect(result.current.loaded.has('t69')).toBe(false);
    expect(gateway.load).toHaveBeenCalledWith('e1', { transactionId: 't120', muteErrors: true });
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it('loads 50 more on loadOlder', async () => {
    const vs = versions(120);
    const { result } = renderHook(() => useVersionData('e1', vs, true), { wrapper });
    await waitFor(() => expect(result.current.loaded.size).toBe(51), { timeout: 4000 });
    act(() => result.current.loadOlder());
    await waitFor(() => expect(result.current.loaded.size).toBe(101), { timeout: 4000 });
    expect(result.current.older).toBe(19);
  });

  it('asks each version once', async () => {
    const vs = versions(3);
    const first = renderHook(() => useVersionData('e1', vs, true), { wrapper });
    await waitFor(() => expect(first.result.current.loaded.size).toBe(3));
    first.unmount();
    const { result } = renderHook(() => useVersionData('e1', vs, true), { wrapper });
    await waitFor(() => expect(result.current.loaded.size).toBe(3));
    expect(gateway.load).toHaveBeenCalledTimes(3);
  });

  it('waits for a yes above 1,000,000 bytes', async () => {
    const vs = versions(3);
    const big = { text: 'x'.repeat(1_000_100) };
    gateway.load.mockImplementation(async (_id: string, o: { transactionId: string }) => envelope(o.transactionId, big));
    const { result } = renderHook(() => useVersionData('e1', vs, true), { wrapper });
    await waitFor(() => expect(result.current.tooLarge).toBeGreaterThan(1_000_000));
    expect(gateway.load).toHaveBeenCalledTimes(1);
    expect(result.current.loaded.has('t3')).toBe(true);
    act(() => result.current.agree());
    await waitFor(() => expect(result.current.loaded.size).toBe(3));
    expect(result.current.tooLarge).toBeUndefined();
  });

  it('collects failures and loads them again on retry', async () => {
    const vs = versions(3);
    gateway.load.mockImplementation(async (_id: string, o: { transactionId: string }) => {
      if (o.transactionId === 't2' && gateway.load.mock.calls.filter((c) => c[1].transactionId === 't2').length === 1) throw new Error('x');
      return envelope(o.transactionId);
    });
    const { result } = renderHook(() => useVersionData('e1', vs, true), { wrapper });
    await waitFor(() => expect(result.current.failed.has('t2')).toBe(true));
    expect(result.current.loaded.size).toBe(2);
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.loaded.size).toBe(3));
    expect(result.current.failed.size).toBe(0);
  });

  it('loads nothing else while the newest version fails, and checks the size after a retry', async () => {
    const vs = versions(3);
    const big = { text: 'x'.repeat(1_000_100) };
    let fail = true;
    gateway.load.mockImplementation(async (_id: string, o: { transactionId: string }) => {
      if (o.transactionId === 't3' && fail) throw new Error('x');
      return envelope(o.transactionId, big);
    });
    const { result } = renderHook(() => useVersionData('e1', vs, true), { wrapper });
    await waitFor(() => expect(result.current.failed.has('t3')).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(gateway.load).toHaveBeenCalledTimes(1);
    expect(result.current.loaded.size).toBe(0);
    fail = false;
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.tooLarge).toBeGreaterThan(1_000_000));
    expect(gateway.load).toHaveBeenCalledTimes(2);
    expect(result.current.loaded.size).toBe(1);
  });

  it('skips a deletion', async () => {
    const vs = versions(2, true);
    const { result } = renderHook(() => useVersionData('e1', vs, true), { wrapper });
    await waitFor(() => expect(result.current.loaded.size).toBe(2));
    expect(result.current.older).toBe(0);
  });
});
