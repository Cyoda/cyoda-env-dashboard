import { describe, it, expect } from 'vitest';
import { ExactNumber } from '../../../api/exactJson';
import type { AuditEvent, EntityChange } from '../../../api/instances';
import type { Json } from './json';
import { buildVersions, historyOf, markOf, versionLabel, workflowOf } from './versions';

const T = '2026-01-01T10:00:00.000000Z';
const upd = (tx: string, user = 'u'): EntityChange => ({ transactionId: tx, timestamp: T, user, changeType: 'UPDATE' });
const create = (tx: string): EntityChange => ({ transactionId: tx, timestamp: T, user: 'u', changeType: 'CREATE' });
const del = (): EntityChange => ({ transactionId: '', timestamp: T, user: 'u', changeType: 'DELETE' });
const sameTime = (...txs: string[]) => txs.map((t) => upd(t));
const ev = (tx: string, eventType: string, data: unknown, state?: string): AuditEvent => ({
  auditEventType: 'StateMachine', severity: 'INFO', utcTime: T, transactionId: tx, eventType, data, state,
});

describe('buildVersions', () => {
  it('keeps the order of cyoda-go, oldest first', () => {
    expect(buildVersions(sameTime('c', 'b', 'a'), []).map((v) => v.transactionId)).toEqual(['a', 'b', 'c']);
  });
  it('makes one version of the changes of one transaction', () => {
    expect(buildVersions([upd('b'), upd('a'), create('a')], []).map((v) => [v.number, v.transactionId, v.kind]))
      .toEqual([[1, 'a', 'created'], [2, 'b', 'saved']]);
  });
  it('takes time and person from the newest change of a transaction', () => {
    const newer = { ...upd('a', 'new'), timestamp: 'later' };
    const [v] = buildVersions([newer, create('a')], []);
    expect(v).toMatchObject({ person: 'new', time: 'later' });
  });
  it('reads transitions and state from the events, which come newest first', () => {
    const events = [
      ev('b', 'STATE_MACHINE_FINISH', { state: 'DONE' }),
      ev('b', 'TRANSITION_MAKE', { transition: 'Auto', newState: 'DONE' }),
      ev('b', 'TRANSITION_MAKE', { transition: 'Book', newState: 'BOOKED' }),
      ev('b', 'WORKFLOW_FOUND', { workflowName: 'ship' }),
      ev('b', 'STATE_MACHINE_START', {}),
    ];
    const [, book] = buildVersions([upd('b'), create('a')], events);
    expect(book).toMatchObject({ transitions: ['Book', 'Auto'], state: 'DONE' });
  });
  it('reads a scheduled firing: its transition and the outer state', () => {
    const events = [ev('b', 'SCHEDULED_TRANSITION_FIRE', { transition: 'Expire' }, 'EXPIRED')];
    const [expire] = buildVersions([upd('b')], events);
    expect(expire).toMatchObject({ transitions: ['Expire'], state: 'EXPIRED' });
  });
  it('falls back to the new state of the last transition', () => {
    const events = [
      ev('b', 'TRANSITION_MAKE', { transition: 'B', newState: 'Y' }),
      ev('b', 'TRANSITION_MAKE', { transition: 'A', newState: 'X' }),
    ];
    expect(buildVersions([upd('b')], events)[0]).toMatchObject({ transitions: ['A', 'B'], state: 'Y' });
  });
  it('ends with the deletion, which has no transaction', () => {
    expect(buildVersions([del(), upd('b')], []).at(-1)).toMatchObject({ kind: 'deleted', transactionId: undefined, number: 2 });
  });
  it('keeps who executed the newest change of a transaction', () => {
    const obo: EntityChange = { ...upd('b', 'alice'), executedBy: { id: 'obo-client', kind: 'service' } };
    const [created, saved] = buildVersions([obo, create('a')], []);
    expect(saved).toMatchObject({ person: 'alice', executedBy: 'obo-client' });
    expect(created.executedBy).toBeUndefined();
  });
  it('leaves the state open without events', () => {
    expect(buildVersions([upd('b')], [])[0].state).toBeUndefined();
  });
});

describe('versionLabel', () => {
  const base = { number: 1, time: T, transitions: [] as string[] };
  it('names transitions, else the kind, else the loopback', () => {
    expect(versionLabel({ ...base, kind: 'saved', transitions: ['Book', 'Auto'] })).toBe('Book, Auto');
    // A save without a transition is cyoda-go's loopback, named as cyoda-go names it.
    expect(versionLabel({ ...base, kind: 'saved' })).toBe('loopback');
    expect(versionLabel({ ...base, kind: 'created' })).toBe('Created');
    expect(versionLabel({ ...base, kind: 'deleted' })).toBe('Deleted');
  });
});

describe('workflowOf', () => {
  it('takes the newest WORKFLOW_FOUND, else the newest scheduled firing', () => {
    expect(workflowOf([ev('a', 'WORKFLOW_FOUND', { workflowName: 'new' }), ev('a', 'WORKFLOW_FOUND', { workflowName: 'old' })])).toBe('new');
    expect(workflowOf([ev('a', 'SCHEDULED_TRANSITION_FIRE', { workflowName: 'sch' })])).toBe('sch');
    expect(workflowOf([])).toBeUndefined();
  });
});

describe('marks and history', () => {
  const versions = buildVersions([upd('c'), upd('b'), create('a')], []);
  const data = (n: number, extra: Json = 'x'): Json => ({ n, extra });
  const loaded = new Map<string, Json>([['a', data(1)], ['b', data(1)], ['c', data(2)]]);
  it('marks changed and same', () => {
    expect(markOf(versions, loaded, 0, ['n'])).toBe('changed');
    expect(markOf(versions, loaded, 1, ['n'])).toBe('same');
    expect(markOf(versions, loaded, 2, ['n'])).toBe('changed');
  });
  it('first version without the field is same', () => {
    expect(markOf(versions, loaded, 0, ['missing'])).toBe('same');
  });
  it('is unknown when the version or the one before is not loaded', () => {
    const part = new Map<string, Json>([['c', data(2)]]);
    expect(markOf(versions, part, 2, ['n'])).toBe('unknown');
    expect(markOf(versions, part, 1, ['n'])).toBe('unknown');
    expect(markOf(versions, new Map([['a', data(1)]]), 1, ['n'])).toBe('unknown');
  });
  it('compares numbers by text: 1.0 and 1 differ, 1.0 and 1.0 do not', () => {
    const l = new Map<string, Json>([['a', { n: new ExactNumber('1.0') }], ['b', { n: 1 }], ['c', { n: 1 }]]);
    expect(markOf(versions, l, 1, ['n'])).toBe('changed');
    expect(markOf(versions, l, 2, ['n'])).toBe('same');
    const same = new Map<string, Json>([['a', { n: new ExactNumber('1.0') }], ['b', { n: new ExactNumber('1.0') }]]);
    expect(markOf(versions, same, 1, ['n'])).toBe('same');
  });
  it('treats a deletion as unknown', () => {
    const vs = buildVersions([del(), upd('a')], []);
    expect(markOf(vs, new Map([['a', data(1)]]), 1, ['n'])).toBe('unknown');
  });
  it('lists only changed versions, newest first', () => {
    expect(historyOf(versions, loaded, ['n']).map((h) => [h.version.transactionId, h.value])).toEqual([['c', 2], ['a', 1]]);
  });
  it('leaves a deletion out of the history', () => {
    const vs = buildVersions([del(), upd('a')], []);
    expect(historyOf(vs, new Map([['a', data(1)]]), ['n']).map((h) => h.version.number)).toEqual([1]);
  });
});
