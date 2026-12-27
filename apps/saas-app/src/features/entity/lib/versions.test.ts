import { describe, it, expect } from 'vitest';
import { ExactNumber } from '../../../api/exactJson';
import type { AuditEvent, EntityChange } from '../../../api/instances';
import type { Json } from './json';
import type { WorkflowDoc } from '../../../api/workflows/workflowDocTypes';
import { buildVersions, historyOf, markLoopbacks, markOf, versionLabel, workflowOf } from './versions';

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
  // cyoda-go records the firing next to the ordinary TRANSITION_MAKE, after it.
  it('reads a scheduled firing: its transition once and the outer state', () => {
    const events = [
      ev('b', 'SCHEDULED_TRANSITION_FIRE', { transition: 'Expire' }, 'EXPIRED'),
      ev('b', 'TRANSITION_MAKE', { transition: 'Expire', newState: 'EXPIRED' }, 'OPEN'),
    ];
    const [expire] = buildVersions([upd('b')], events);
    expect(expire).toMatchObject({ transitions: ['Expire'], state: 'EXPIRED', scheduled: true });
  });
  it('counts a scheduled firing once, with what it ran into after it', () => {
    const events = [
      ev('b', 'SCHEDULED_TRANSITION_FIRE', { transition: 'Expire' }, 'ARCHIVED'),
      ev('b', 'TRANSITION_MAKE', { transition: 'Archive', newState: 'ARCHIVED' }, 'EXPIRED'),
      ev('b', 'TRANSITION_MAKE', { transition: 'Expire', newState: 'EXPIRED' }, 'OPEN'),
    ];
    expect(buildVersions([upd('b')], events)[0].transitions).toEqual(['Expire', 'Archive']);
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
  it('keeps the transaction of a deletion apart: there is no version to load in it', () => {
    const [, gone] = buildVersions([{ ...del(), transactionId: 'd' }, upd('b')], []);
    expect(gone).toMatchObject({ kind: 'deleted', transactionId: undefined, deletedIn: 'd' });
    expect(buildVersions([del()], [])[0].deletedIn).toBeUndefined();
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

describe('markLoopbacks', () => {
  // `Book` is named by a save; `Auto` and `Next` run by themselves.
  const WF: WorkflowDoc[] = [{
    version: '1.0', name: 'ship', initialState: 'NEW', states: {
      NEW: { transitions: [{ name: 'Book', next: 'BOOKED', manual: true }, { name: 'Auto', next: 'CHECKED', manual: false }] },
      BOOKED: { transitions: [{ name: 'Auto', next: 'DONE', manual: false }] },
      CHECKED: { transitions: [{ name: 'Next', next: 'DONE', manual: false }] },
    },
  }];
  const make = (tx: string, transition: string, from: string, workflowName = 'ship') =>
    ev(tx, 'TRANSITION_MAKE', { transition, newState: 'X', workflowName }, from);
  const label = (events: AuditEvent[]) => versionLabel(markLoopbacks(buildVersions([upd('b')], events), WF)[0]);

  it('reads loopback first when every transition the save ran is automatic', () => {
    expect(label([make('b', 'Next', 'CHECKED'), make('b', 'Auto', 'NEW')])).toBe('loopback, then Auto, Next');
  });
  it('reads as before when the first transition is manual: the save named it', () => {
    expect(label([make('b', 'Auto', 'BOOKED'), make('b', 'Book', 'NEW')])).toBe('Book, Auto');
  });
  it('reads as before without the workflow, or when it does not hold the transition', () => {
    const events = [make('b', 'Auto', 'NEW')];
    expect(versionLabel(markLoopbacks(buildVersions([upd('b')], events), undefined)[0])).toBe('Auto');
    expect(label([make('b', 'Gone', 'NEW')])).toBe('Gone');
    expect(label([make('b', 'Auto', 'NEW', 'other')])).toBe('Auto');
    expect(label([make('b', 'Auto', 'NOWHERE')])).toBe('Auto');
  });
  it('leaves a scheduled firing and a creation alone: neither is a save', () => {
    const fired = [
      ev('b', 'SCHEDULED_TRANSITION_FIRE', { transition: 'Auto', workflowName: 'ship', sourceState: 'NEW' }, 'CHECKED'),
      make('b', 'Auto', 'NEW'),
    ];
    expect(label(fired)).toBe('Auto');
    const created = buildVersions([create('a')], [make('a', 'Auto', 'NEW')]);
    expect(versionLabel(markLoopbacks(created, WF)[0])).toBe('Auto');
  });
});

describe('markLoopbacks with what cyoda-go says the save used', () => {
  const WF: WorkflowDoc[] = [{
    version: '1.0', name: 'ship', initialState: 'NEW', states: {
      NEW: { transitions: [{ name: 'Book', next: 'BOOKED', manual: true }, { name: 'Check', next: 'CHECKED', manual: false }] },
    },
  }];
  const make = (transition: string) => ev('b', 'TRANSITION_MAKE', { transition, newState: 'X', workflowName: 'ship' }, 'NEW');
  const label = (transition: string, said: string, workflows: WorkflowDoc[] | undefined = WF) =>
    versionLabel(markLoopbacks(buildVersions([upd('b')], [make(transition)]), workflows, new Map([['b', said]]))[0]);

  it('takes it over the workflow, which can only guess', () => {
    // A manual transition can run by itself only after a loopback that cyoda-go names.
    expect(label('Book', 'loopback')).toBe('loopback, then Book');
    // A save can name an automatic transition.
    expect(label('Check', 'Check')).toBe('Check');
  });
  it('needs no workflow', () => {
    expect(label('Check', 'loopback', [])).toBe('loopback, then Check');
  });
  it('falls back to the workflow on a value that is not a transition the version made', () => {
    expect(label('Check', 'workflow')).toBe('loopback, then Check');
    expect(label('Book', 'UPDATE')).toBe('Book');
  });
  it('leaves a scheduled firing and a creation alone', () => {
    const fired = [ev('b', 'SCHEDULED_TRANSITION_FIRE', { transition: 'Check' }, 'CHECKED'), make('Check')];
    const said = new Map([['b', 'loopback']]);
    expect(versionLabel(markLoopbacks(buildVersions([upd('b')], fired), WF, said)[0])).toBe('Check');
    expect(versionLabel(markLoopbacks(buildVersions([create('b')], [make('Check')]), WF, said)[0])).toBe('Check');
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
