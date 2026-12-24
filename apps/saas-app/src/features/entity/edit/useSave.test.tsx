import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import type { EntityChange } from '../../../api/instances';
import { ExactNumber } from '../../../api/exactJson';
import { SESSION_QUERY_KEY } from '../../../auth/session';

const gateway = {
  save: vi.fn(),
  load: vi.fn(),
  loadTransitionNames: vi.fn(),
  loadChanges: vi.fn(),
};
vi.mock('../../../api/instances', () => ({ getInstancesGateway: () => gateway }));

import { useCheckSaved, useSave, type SaveResult } from './useSave';

const REF = { entityName: 'Order', modelVersion: 1 };
const T = '2026-01-01T10:00:00Z';
const change = (tx: string, user?: string, changeType: EntityChange['changeType'] = 'UPDATE'): EntityChange => ({
  transactionId: tx, timestamp: T, user, changeType,
});
/** Newest first, as cyoda-go sends them: tx-1 was loaded, tx-2 and tx-3 came after. */
const NEWER = [change('tx-3', 'bob'), change('tx-2', 'carl'), change('tx-1', 'ann'), change('tx-0', 'ann', 'CREATE')];

function problem(status: number | undefined, errorCode?: string, detail = 'boom', more: Record<string, unknown> = {}) {
  if (status === undefined) return new AxiosError('Network Error', 'ERR_NETWORK');
  const data = { status, detail, properties: { ...(errorCode ? { errorCode } : {}), ...more } };
  return new AxiosError('failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
    status, data, statusText: '', headers: {}, config: {} as never,
  });
}

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

function setup() {
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const { result } = renderHook(() => useSave('e1', REF), { wrapper });
  return { save: result.current, invalidate };
}

const DATA = { big: new ExactNumber('12345678901234567890'), n: 1 };
const invalidated = (spy: ReturnType<typeof setup>['invalidate']) => spy.mock.calls.map((c) => c[0]?.queryKey);
const ENTITY_KEYS = [['entity', 'e1', 'latest'], ['entity', 'e1', 'changes'], ['entity', 'e1', 'events']];
const MODEL_KEY = ['entity', 'model', 'Order', 1];

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(SESSION_QUERY_KEY, { environmentName: 'x', provider: { displayName: 'p' }, person: { id: 'sub-ann', displayName: 'ann' } });
  gateway.save.mockResolvedValue({ transactionId: 'tx-2' });
  gateway.load.mockResolvedValue({ data: {}, meta: { transactionId: 'tx-1', state: 'NEW' } });
  gateway.loadTransitionNames.mockResolvedValue(['Book', 'Cancel']);
  gateway.loadChanges.mockResolvedValue(NEWER);
});

describe('useSave', () => {
  it('saves with If-Match and the data as it is, and shows the truth afterwards', async () => {
    const { save, invalidate } = setup();
    await expect(save({ data: DATA, loaded: 'tx-1', changesModel: false })).resolves.toEqual({ kind: 'saved', transactionId: 'tx-2' });
    expect(gateway.save).toHaveBeenCalledWith('e1', DATA, 'tx-1', undefined);
    expect(JSON.stringify(gateway.save.mock.calls[0][1])).toBe('{"big":12345678901234567890,"n":1}');
    expect(invalidated(invalidate)).toEqual(expect.arrayContaining(ENTITY_KEYS));
    expect(invalidated(invalidate)).not.toContainEqual(MODEL_KEY);
  });

  it('fires a transition', async () => {
    const { save } = setup();
    await save({ data: DATA, loaded: 'tx-1', transition: 'Book', changesModel: false });
    expect(gateway.save).toHaveBeenCalledWith('e1', DATA, 'tx-1', 'Book');
  });

  it.each([
    [412, 'ENTITY_MODIFIED'],
    [409, 'CONFLICT'],
  ])('takes %i %s for stale, with the newest version and its person', async (status, code) => {
    gateway.save.mockRejectedValue(problem(status, code));
    const { save, invalidate } = setup();
    const result = (await save({ data: DATA, loaded: 'tx-1', changesModel: false })) as Extract<SaveResult, { kind: 'stale' }>;
    expect(result.kind).toBe('stale');
    expect(result.by).toEqual(expect.objectContaining({ transactionId: 'tx-3', person: 'bob', number: 4 }));
    expect(result.partly).toBe(false);
    expect(gateway.save).toHaveBeenCalledTimes(1);
    expect(invalidated(invalidate)).toEqual(expect.arrayContaining(ENTITY_KEYS));
  });

  it('says partly when one of the newer versions is by this person', async () => {
    gateway.save.mockRejectedValue(problem(412, 'ENTITY_MODIFIED'));
    gateway.loadChanges.mockResolvedValue([change('tx-3', 'bob'), change('tx-2', 'ann'), change('tx-1', 'ann')]);
    const { save } = setup();
    await expect(save({ data: DATA, loaded: 'tx-1', changesModel: false })).resolves.toEqual(
      expect.objectContaining({ kind: 'stale', partly: true }),
    );
  });

  it('matches the person by the session id as well', async () => {
    gateway.save.mockRejectedValue(problem(412, 'ENTITY_MODIFIED'));
    gateway.loadChanges.mockResolvedValue([change('tx-2', 'sub-ann'), change('tx-1', 'bob')]);
    const { save } = setup();
    await expect(save({ data: DATA, loaded: 'tx-1', changesModel: false })).resolves.toEqual(
      expect.objectContaining({ kind: 'stale', partly: true }),
    );
  });

  it('says partly when it cannot tell: no session person, a version without a person, or no versions', async () => {
    gateway.save.mockRejectedValue(problem(412, 'ENTITY_MODIFIED'));
    client.setQueryData(SESSION_QUERY_KEY, { environmentName: 'x', provider: { displayName: 'p' } });
    let result = await setup().save({ data: DATA, loaded: 'tx-1', changesModel: false });
    expect(result).toEqual(expect.objectContaining({ kind: 'stale', partly: true }));

    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(SESSION_QUERY_KEY, { environmentName: 'x', provider: { displayName: 'p' }, person: { id: 's', displayName: 'ann' } });
    gateway.loadChanges.mockResolvedValue([change('tx-2'), change('tx-1', 'ann')]);
    result = await setup().save({ data: DATA, loaded: 'tx-1', changesModel: false });
    expect(result).toEqual(expect.objectContaining({ kind: 'stale', partly: true }));

    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    gateway.loadChanges.mockRejectedValue(problem(503));
    result = await setup().save({ data: DATA, loaded: 'tx-1', changesModel: false });
    expect(result).toEqual({ kind: 'stale', partly: true });
  });

  it('gives cyoda-go\'s reason and code for a refusal', async () => {
    gateway.save.mockRejectedValue(problem(409, 'UNIQUE_VIOLATION', 'UNIQUE_VIOLATION: key by-email taken'));
    const { save, invalidate } = setup();
    await expect(save({ data: DATA, loaded: 'tx-1', changesModel: false })).resolves.toEqual({
      kind: 'refused', detail: 'UNIQUE_VIOLATION: key by-email taken', code: 'UNIQUE_VIOLATION',
    });
    expect(invalidated(invalidate)).toEqual(expect.arrayContaining(ENTITY_KEYS));
  });

  it('places a refusal at the path it names', async () => {
    gateway.save.mockRejectedValue(problem(400, 'VALIDATION_FAILED', 'VALIDATION_FAILED: Validation failed: zz: unexpected field not present in model'));
    let result = await setup().save({ data: DATA, loaded: 'tx-1', changesModel: false });
    expect(result).toEqual({
      kind: 'refused', code: 'VALIDATION_FAILED', path: ['zz'],
      detail: 'VALIDATION_FAILED: Validation failed: zz: unexpected field not present in model',
    });

    gateway.save.mockRejectedValue(problem(400, 'INCOMPATIBLE_TYPE', 'not assignable', { fieldPath: 'legs[0].m' }));
    result = await setup().save({ data: DATA, loaded: 'tx-1', changesModel: false });
    expect(result).toEqual({ kind: 'refused', code: 'INCOMPATIBLE_TYPE', path: ['legs', 0, 'm'], detail: 'not assignable' });

    gateway.save.mockRejectedValue(problem(400, 'BAD_REQUEST', 'empty body'));
    result = await setup().save({ data: DATA, loaded: 'tx-1', changesModel: false });
    expect(result).toEqual({ kind: 'refused', code: 'BAD_REQUEST', detail: 'empty body' });
  });

  // Each was answered before anything was stored: refused, with cyoda-go's reason, and the person can save again.
  it.each([
    [409, 'EPOCH_MISMATCH', 'EPOCH_MISMATCH: the shard changed owner'],
    [404, 'ENTITY_NOT_FOUND', 'ENTITY_NOT_FOUND: entity id=e1 not found'],
    [408, 'REQUEST_TIMEOUT', 'the request was not read in time'],
  ])('takes %i %s for refused, not stale or unknown', async (status, code, detail) => {
    gateway.save.mockRejectedValue(problem(status, code, detail));
    const { save } = setup();
    await expect(save({ data: DATA, loaded: 'tx-1', changesModel: false })).resolves.toEqual({ kind: 'refused', detail, code });
    expect(gateway.save).toHaveBeenCalledTimes(1);
    expect(gateway.loadChanges).not.toHaveBeenCalled();
  });

  it.each([[undefined], [500], [502], [503], [504]])('takes %s for unknown, sends nothing again and leaves the page as it is', async (status) => {
    gateway.save.mockRejectedValue(problem(status, status === undefined ? undefined : 'X', 'gone'));
    const { save, invalidate } = setup();
    const result = await save({ data: DATA, loaded: 'tx-1', changesModel: false });
    expect(result.kind).toBe('unknown');
    expect(gateway.save).toHaveBeenCalledTimes(1);
    expect(invalidated(invalidate)).toEqual([]);
  });

  describe('when the save may change the model', () => {
    it('checks the latest version and the transition first, then saves', async () => {
      const order: string[] = [];
      gateway.load.mockImplementation(async () => {
        order.push('load');
        return { data: {}, meta: { transactionId: 'tx-1' } };
      });
      gateway.loadTransitionNames.mockImplementation(async () => {
        order.push('transitions');
        return ['Book'];
      });
      gateway.save.mockImplementation(async () => {
        order.push('save');
        return { transactionId: 'tx-2' };
      });
      const { save } = setup();
      await expect(save({ data: DATA, loaded: 'tx-1', transition: 'Book', changesModel: true })).resolves.toEqual({
        kind: 'saved', transactionId: 'tx-2',
      });
      expect(order.indexOf('save')).toBe(2);
      expect(gateway.load).toHaveBeenCalledWith('e1', { muteErrors: true });
      expect(gateway.loadTransitionNames).toHaveBeenCalledWith('e1');
    });

    it('does not send when there is a newer version', async () => {
      gateway.load.mockResolvedValue({ data: {}, meta: { transactionId: 'tx-9' } });
      const { save, invalidate } = setup();
      await expect(save({ data: DATA, loaded: 'tx-1', changesModel: true })).resolves.toEqual({ kind: 'not sent', reason: 'newer version' });
      expect(gateway.save).not.toHaveBeenCalled();
      expect(invalidated(invalidate)).toEqual(expect.arrayContaining([...ENTITY_KEYS, MODEL_KEY]));
    });

    it('does not send when the transition is no longer offered', async () => {
      gateway.loadTransitionNames.mockResolvedValue(['Cancel']);
      const { save } = setup();
      await expect(save({ data: DATA, loaded: 'tx-1', transition: 'Book', changesModel: true })).resolves.toEqual({
        kind: 'not sent', reason: 'transition gone',
      });
      expect(gateway.save).not.toHaveBeenCalled();
    });

    it('does not send when the check fails, and says why', async () => {
      gateway.loadTransitionNames.mockRejectedValue(problem(400, 'WORKFLOW_FAILED', 'criterion failed'));
      const { save } = setup();
      await expect(save({ data: DATA, loaded: 'tx-1', transition: 'Book', changesModel: true })).resolves.toEqual({
        kind: 'not sent', reason: 'check failed', detail: 'criterion failed',
      });
      expect(gateway.save).not.toHaveBeenCalled();
    });

    it.each([
      ['saved', () => gateway.save.mockResolvedValue({ transactionId: 'tx-2' })],
      ['refused', () => gateway.save.mockRejectedValue(problem(400, 'VALIDATION_FAILED'))],
      ['stale', () => gateway.save.mockRejectedValue(problem(412, 'ENTITY_MODIFIED'))],
      ['unknown', () => gateway.save.mockRejectedValue(problem(503))],
      ['not sent', () => gateway.load.mockResolvedValue({ data: {}, meta: { transactionId: 'tx-9' } })],
    ])('loads the model again after %s', async (kind, arrange) => {
      arrange();
      const { save, invalidate } = setup();
      const result = await save({ data: DATA, loaded: 'tx-1', changesModel: true });
      expect(result.kind).toBe(kind);
      expect(invalidated(invalidate)).toContainEqual(MODEL_KEY);
    });
  });

  it('makes neither check without a change of the model', async () => {
    const { save } = setup();
    await save({ data: DATA, loaded: 'tx-1', transition: 'Book', changesModel: false });
    expect(gateway.load).not.toHaveBeenCalled();
    expect(gateway.loadTransitionNames).not.toHaveBeenCalled();
  });
});

describe('useCheckSaved', () => {
  const check = () => renderHook(() => useCheckSaved('e1'), { wrapper }).result.current;

  it('finds a newer version by this person, and tells whether it holds exactly what was sent', async () => {
    gateway.loadChanges.mockResolvedValue([change('tx-2', 'ann'), change('tx-1', 'bob')]);
    gateway.load.mockResolvedValue({ data: { n: 1, big: new ExactNumber('12345678901234567890') }, meta: { transactionId: 'tx-2' } });
    await expect(check()('tx-1', DATA)).resolves.toEqual({
      kind: 'mine', same: true, version: expect.objectContaining({ transactionId: 'tx-2', number: 2 }),
    });
    expect(gateway.load).toHaveBeenCalledWith('e1', { transactionId: 'tx-2', muteErrors: true });

    gateway.load.mockResolvedValue({ data: { n: 2, big: new ExactNumber('12345678901234567890') }, meta: { transactionId: 'tx-2' } });
    client.removeQueries({ queryKey: ['entity', 'e1', 'version'] });
    await expect(check()('tx-1', DATA)).resolves.toEqual(expect.objectContaining({ kind: 'mine', same: false }));
  });

  it('finds a newer version by somebody else, or by nobody known', async () => {
    await expect(check()('tx-1', DATA)).resolves.toEqual({
      kind: 'other', version: expect.objectContaining({ transactionId: 'tx-3', person: 'bob' }),
    });
    gateway.loadChanges.mockResolvedValue([change('tx-2'), change('tx-1', 'ann')]);
    await expect(check()('tx-1', DATA)).resolves.toEqual(expect.objectContaining({ kind: 'other' }));
  });

  it('says when there is no newer version, reading the versions afresh', async () => {
    client.setQueryData(['entity', 'e1', 'changes'], NEWER);
    gateway.loadChanges.mockResolvedValue([change('tx-1', 'ann'), change('tx-0', 'ann', 'CREATE')]);
    await expect(check()('tx-1', DATA)).resolves.toEqual({ kind: 'none' });
    expect(gateway.loadChanges).toHaveBeenCalledTimes(1);
  });

  it('fails when the versions cannot be read, or the loaded one is not among them', async () => {
    gateway.loadChanges.mockRejectedValue(problem(503));
    await expect(check()('tx-1', DATA)).rejects.toBeDefined();
    gateway.loadChanges.mockResolvedValue([change('tx-5', 'ann')]);
    await expect(check()('tx-1', DATA)).rejects.toBeDefined();
  });
});
