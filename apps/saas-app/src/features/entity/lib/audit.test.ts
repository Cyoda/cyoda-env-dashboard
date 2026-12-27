import { describe, expect, it } from 'vitest';
import { ExactNumber } from '../../../api/exactJson';
import type { AuditEvent, EntityChange } from '../../../api/instances';
import split from './splitRun.fixture.json';
import { continueRuns, laterRuns, pathOf, runsOf, stateAfter, stepText } from './audit';
import { buildVersions, markLoopbacks, versionLabel, type Version } from './versions';

const T = '2026-01-01T10:00:00.000000Z';
const ev = (eventType: string | undefined, data: unknown, more: Partial<AuditEvent> = {}): AuditEvent => ({
  auditEventType: 'StateMachine', severity: 'INFO', utcTime: T, transactionId: 'a', eventType, data, ...more,
});
const time = (ms: number) => `time(${ms})`;
const CHANGED = 'The entity had changed since it was read.';
const NO_AUTO = 'No automated transition from state "A"';

describe('stepText', () => {
  it.each<[AuditEvent, string, string | undefined]>([
    [ev('STATE_MACHINE_START', {}, { state: 'APPROVED' }), 'Started', 'From APPROVED'],
    [ev('STATE_MACHINE_START', {}), 'Started', undefined],
    [ev('WORKFLOW_FOUND', { workflowName: 'fulfilment' }), 'Workflow fulfilment chosen', undefined],
    [ev('WORKFLOW_SKIP', { workflowName: 'returns', reason: 'no match' }), 'Workflow returns passed over', 'no match'],
    [ev('TRANSITION_MAKE', { transition: 'ship', newState: 'SHIPPED' }, { state: 'APPROVED' }), 'ship: APPROVED → SHIPPED', undefined],
    [ev('TRANSITION_NOT_MATCH_CRITERION', { transition: 'auto', reason: 'criterion did not match' }), 'auto did not run', 'criterion did not match'],
    [ev('TRANSITION_NOT_FOUND', { transition: 'x' }, { details: 'it is disabled' }), 'x could not be made', 'it is disabled'],
    [ev('TRANSITION_ABORTED', { transition: 'x', reason: 'ENTITY_MODIFIED' }), 'x stopped', CHANGED],
    [ev('TRANSITION_ABORTED', { reason: 'ENTITY_MODIFIED' }), 'The save stopped', CHANGED],
    [ev('PAUSE_FOR_PROCESSING', { transition: 'ship', processNames: ['a', 'b'] }), 'Processors to run: a, b', 'ship'],
    [ev('STATE_PROCESS_RESULT', { processorName: 'a', success: true, executionMode: 'SYNC' }), 'Processor a finished', 'SYNC'],
    [ev('STATE_PROCESS_RESULT', { processorName: 'a', success: false, failReason: 'boom', executionMode: 'SYNC' }), 'Processor a failed', 'boom · SYNC'],
    [ev('STATE_MACHINE_FINISH', { stopReason: { description: NO_AUTO } }, { state: 'A' }), 'Stopped in A', NO_AUTO],
    [ev('SCHEDULED_TRANSITION_ARM', { transition: 'later', scheduledTime: 1798324896540 }), 'later scheduled', 'For time(1798324896540)'],
    [ev('SCHEDULED_TRANSITION_ARM', { transition: 'later', scheduledTime: new ExactNumber('1.0') }), 'later scheduled', 'For time(1)'],
    [ev('SCHEDULED_TRANSITION_ARM', { transition: 'later', scheduledTime: 'soon' }), 'later scheduled', undefined],
    // Beyond what a Date can hold.
    [ev('SCHEDULED_TRANSITION_ARM', { transition: 'later', scheduledTime: 9e15 }), 'later scheduled', undefined],
    [ev('SCHEDULED_TRANSITION_ARM', { transition: 'later' }), 'later scheduled', undefined],
    [ev('SCHEDULED_TRANSITION_FIRE', { transition: 'later', sourceState: 'A' }), 'later fired by its schedule', 'From A'],
    [ev('SCHEDULED_TRANSITION_EXPIRE', { transition: 'later' }, { details: 'too late' }), 'later expired', 'too late'],
    [ev('SCHEDULED_TRANSITION_CANCEL', { transition: 'later' }), 'later was cancelled', undefined],
    [ev('SCHEDULED_TRANSITION_FAIL', { transition: 'later', reason: 'R' }, { details: 'D' }), 'later failed', 'R'],
    [ev('NEW_KIND', {}, { details: 'Something new' }), 'Something new', undefined],
    [ev('NEW_KIND', {}), 'NEW_KIND', undefined],
    [ev('constructor', {}), 'constructor', undefined],
    [ev('TRANSITION_MAKE', undefined, { details: 'D' }), 'D', undefined],
    [ev('TRANSITION_MAKE', null, { details: 'D' }), 'D', undefined],
    [ev('TRANSITION_MAKE', [], { details: 'D' }), 'D', undefined],
    [ev('TRANSITION_MAKE', { transition: 7, newState: 'B' }, { state: 'A', details: 'D' }), 'D', undefined],
    [ev('PAUSE_FOR_PROCESSING', { processNames: 'a' }, { details: 'D' }), 'D', undefined],
    [ev('STATE_PROCESS_RESULT', { processorName: 'a' }, { details: 'D' }), 'D', undefined],
  ])('%#: says %s as "%s"', (event, what, why) => {
    const said = stepText(event, time);
    expect(said.what).toBe(what);
    expect(said.why).toBe(why);
  });

  it('says something for an event without type or details', () => {
    expect(stepText(ev(undefined, undefined), time).what).toBe('Unknown event');
  });
});

describe('stateAfter', () => {
  it.each<[AuditEvent, string | undefined]>([
    [ev('TRANSITION_MAKE', { newState: 'B' }, { state: 'A' }), 'B'],
    [ev('STATE_MACHINE_FINISH', { state: 'C' }, { state: 'A' }), 'C'],
    [ev('STATE_MACHINE_FINISH', {}, { state: 'A' }), 'A'],
    [ev('TRANSITION_NOT_MATCH_CRITERION', { newState: 'B' }, { state: 'A' }), 'A'],
    [ev('WORKFLOW_FOUND', {}), undefined],
    [ev('WORKFLOW_FOUND', {}, { state: '' }), undefined],
  ])('%#', (event, state) => expect(stateAfter(event)).toBe(state));
});

const at = (second: number) => `2026-01-01T10:00:0${second}.000000Z`;
const version = (number: number, transactionId: string | undefined, second: number, more: Partial<Version> = {}): Version => ({
  number, transactionId, time: at(second), kind: 'saved', transitions: [], ...more,
});
/** An event named by its details. */
const step = (transactionId: string, details: string, second: number) =>
  ev('X', {}, { transactionId, details, utcTime: at(second) });

describe('runsOf', () => {
  const a = version(1, 'a', 1);
  const b = version(2, 'b', 5);
  const ids = (versions: Version[], events: AuditEvent[]) => runsOf(versions, events).map((r) => r.transactionId);

  it('makes one run of each version, its steps oldest first', () => {
    const runs = runsOf([a, b], [step('b', 'b2', 5), step('b', 'b1', 5), step('a', 'a2', 1), step('a', 'a1', 1)]);
    expect(runs.map((r) => [r.transactionId, r.steps.map((s) => s.details), r.versions])).toEqual([
      ['a', ['a1', 'a2'], [a]],
      ['b', ['b1', 'b2'], [b]],
    ]);
  });
  it('keeps the order of the versions, whatever their times say', () => {
    expect(ids([version(1, 'a', 5), version(2, 'b', 5), version(3, 'c', 1)], [])).toEqual(['a', 'b', 'c']);
  });
  it('gives a version without events a run without steps', () => {
    expect(runsOf([a], [])).toEqual([{ transactionId: 'a', steps: [], versions: [a] }]);
  });
  it('puts events that made no version in their place by time', () => {
    const [, x] = runsOf([a, b], [step('x', 'x2', 3), step('x', 'x1', 3)]);
    expect(x).toMatchObject({ transactionId: 'x', versions: [] });
    expect(x.steps.map((s) => s.details)).toEqual(['x1', 'x2']);
    expect(ids([a, b], [step('x', '', 3)])).toEqual(['a', 'x', 'b']);
    expect(ids([a, b], [step('x', '', 1)])).toEqual(['a', 'x', 'b']);
    expect(ids([a, b], [step('x', '', 9)])).toEqual(['a', 'b', 'x']);
    expect(ids([a, b], [step('x', '', 0)])).toEqual(['x', 'a', 'b']);
    expect(ids([a, b], [step('y', '', 4), step('x', '', 3)])).toEqual(['a', 'x', 'y', 'b']);
  });
  it('puts them last when their time cannot be read', () => {
    expect(ids([a, b], [{ ...step('x', '', 1), utcTime: 'then' }, step('y', '', 9)])).toEqual(['a', 'b', 'y', 'x']);
  });
  it('gives the events of a deletion to its version', () => {
    const gone = version(2, undefined, 5, { kind: 'deleted', deletedIn: 'd' });
    expect(runsOf([a, gone], [step('d', 'd1', 5)])).toEqual([
      { transactionId: 'a', steps: [], versions: [a] },
      { transactionId: 'd', steps: [step('d', 'd1', 5)], versions: [gone] },
    ]);
  });
  it('takes a transaction of any name', () => {
    expect(ids([version(1, '__proto__', 1)], [step('constructor', '', 2)])).toEqual(['__proto__', 'constructor']);
  });
});

describe('laterRuns', () => {
  it('has the runs without a version up to the next version', () => {
    const runs = runsOf([version(1, 'a', 1), version(2, 'b', 5)], [step('y', '', 4), step('x', '', 3)]);
    expect(laterRuns(runs, runs[0]).map((r) => r.transactionId)).toEqual(['x', 'y']);
    expect(laterRuns(runs, runs[3])).toEqual([]);
  });
});

describe('pathOf', () => {
  const make = (from: string | undefined, to: string | undefined) => ev('TRANSITION_MAKE', { transition: 't', newState: to }, { state: from });
  it('follows the transitions made', () => {
    expect(pathOf([ev('WORKFLOW_FOUND', {}), make('NEW', 'VALIDATED')])).toEqual({ kind: 'path', states: ['NEW', 'VALIDATED'] });
    expect(pathOf([make('APPROVED', 'SHIPPED'), make('SHIPPED', 'IN_TRANSIT')])).toEqual({ kind: 'path', states: ['APPROVED', 'SHIPPED', 'IN_TRANSIT'] });
    expect(pathOf([make('A', 'A')])).toEqual({ kind: 'path', states: ['A', 'A'] });
  });
  it('has none without a transition', () => expect(pathOf([ev('WORKFLOW_FOUND', {}, { state: 'A' })])).toEqual({ kind: 'none' }));
  it('is uncertain when the transitions make no chain', () => {
    expect(pathOf([make('A', 'B'), make('C', 'D')])).toEqual({ kind: 'uncertain' });
    expect(pathOf([make('A', undefined)])).toEqual({ kind: 'uncertain' });
    expect(pathOf([make(undefined, 'B')])).toEqual({ kind: 'uncertain' });
  });
});

describe('a run that saved the entity more than once, as recorded', () => {
  const cases = split.cases as unknown as Record<string, { changes: EntityChange[]; events: AuditEvent[] }>;
  const runsIn = (name: string) => runsOf(buildVersions(cases[name].changes, cases[name].events), cases[name].events);
  const numbers = (runs: ReturnType<typeof runsOf>) => runs.map((r) => r.versions.map((v) => v.number));

  describe.each(['false', 'true'])('startNewTxOnDispatch %s', (flag) => {
    it.each([
      ['nothing after', [[1], [2, 3], [4]], ['A', 'B']],
      ['automated after', [[1], [2, 3], [4]], ['A', 'B', 'C']],
      ['two transitions', [[1], [2, 3, 4], [5]], ['A', 'B', 'C', 'D']],
      ['two processors', [[1], [2, 3, 4], [5]], ['A', 'B', 'C']],
    ])('%s', (name, versions, states) => {
      const runs = runsIn(`${name}, startNewTxOnDispatch ${flag}`);
      expect(numbers(runs)).toEqual(versions);
      expect(pathOf(runs[1].steps)).toEqual({ kind: 'path', states });
      expect(runs[1].transactionId).toBe(runs[1].versions[0].transactionId);
      const count = cases[`${name}, startNewTxOnDispatch ${flag}`].events.length;
      expect(runs.reduce((sum, r) => sum + r.steps.length, 0)).toBe(count);
    });
    it('a processor that failed made no version', () => {
      expect(numbers(runsIn(`fails, startNewTxOnDispatch ${flag}`))).toEqual([[1], [2], [3]]);
    });
  });

  const result = (tx: string, executionMode: string, success = true) => ev('STATE_PROCESS_RESULT', { executionMode, processorName: 'p', success }, { transactionId: tx });
  const three = [version(1, 'a', 1), version(2, 'b', 2), version(3, 'c', 3)];
  it('leaves a version without events alone after a run without such a processor', () => {
    expect(numbers(runsOf(three.slice(0, 2), [result('a', 'SYNC')]))).toEqual([[1], [2]]);
  });
  it('leaves it alone when another run is between', () => {
    expect(numbers(runsOf(three, [ev('STATE_MACHINE_START', {}, { transactionId: 'b' }), result('a', 'COMMIT_BEFORE_DISPATCH')]))).toEqual([[1], [2], [3]]);
    expect(numbers(runsOf(three, [ev('SCHEDULED_TRANSITION_FIRE', {}, { transactionId: 'b' }), result('a', 'COMMIT_BEFORE_DISPATCH')]))).toEqual([[1], [2], [3]]);
  });
  it('takes no more versions than the processors committed', () => {
    expect(numbers(runsOf(three, [result('a', 'COMMIT_BEFORE_DISPATCH')]))).toEqual([[1, 2], [3]]);
  });
  it('takes no deletion', () => {
    expect(numbers(runsOf([three[0], version(2, undefined, 2, { kind: 'deleted', deletedIn: 'd' })], [result('a', 'COMMIT_BEFORE_DISPATCH')]))).toEqual([[1], [2]]);
  });
});

describe('the versions of a run that saved the entity more than once, as recorded', () => {
  const cases = split.cases as unknown as Record<string, { changes: EntityChange[]; events: AuditEvent[]; states: Record<string, string> }>;
  const flow = (made: [string, string, boolean][]) => [{
    version: '1.0', name: 'handling', initialState: 'A',
    states: Object.fromEntries(made.map(([from, name, manual]) => [from, { transitions: [{ name, next: 'X', manual }] }])),
  }];
  const workflows = flow([['A', 'go', true], ['B', 'next', false], ['C', 'last', false]]);
  const read = ({ changes, events }: { changes: EntityChange[]; events: AuditEvent[] }, flows = workflows) =>
    markLoopbacks(continueRuns(buildVersions(changes, events), events), flows);

  describe.each(['false', 'true'])('startNewTxOnDispatch %s', (flag) => {
    it.each([
      ['nothing after', ['Created', 'go', 'go, continued', 'loopback']],
      ['automated after', ['Created', 'go', 'go, continued: next', 'loopback']],
      ['two transitions', ['Created', 'go', 'go, continued', 'go, continued: next, last', 'loopback']],
      ['two processors', ['Created', 'go', 'go, continued', 'go, continued: next', 'loopback']],
      ['fails', ['Created', 'loopback', 'loopback']],
    ])('%s: each has its own state and says what it continues', (name, labels) => {
      const recorded = cases[`${name}, startNewTxOnDispatch ${flag}`];
      const versions = read(recorded);
      expect(versions.map(versionLabel)).toEqual(labels);
      // As cyoda-go says of each version itself.
      if (name !== 'fails') expect(versions.map((v) => v.state)).toEqual(versions.map((v) => recorded.states[v.transactionId!]));
    });
  });

  it('continues a loopback when the save named no transition', () => {
    const recorded = cases['automated after, startNewTxOnDispatch false'];
    const labels = read(recorded, flow([['A', 'go', false], ['B', 'next', false]])).map(versionLabel);
    expect(labels.slice(1, 3)).toEqual(['loopback, then go', 'loopback, continued: next']);
  });

  it('counts a transition made before the first processor to the version saved there', () => {
    const steps = [
      ev('STATE_MACHINE_START', {}, { transactionId: 'a' }),
      ev('TRANSITION_MAKE', { transition: 'go', newState: 'B' }, { transactionId: 'a', state: 'A' }),
      ev('STATE_PROCESS_RESULT', { executionMode: 'COMMIT_BEFORE_DISPATCH', success: true }, { transactionId: 'a', state: 'B' }),
      ev('TRANSITION_MAKE', { transition: 'next', newState: 'C' }, { transactionId: 'a', state: 'B' }),
      ev('STATE_MACHINE_FINISH', { state: 'C' }, { transactionId: 'a', state: 'C' }),
    ].reverse();
    const [first, second] = continueRuns([version(1, 'a', 1), version(2, 'b', 2)], steps);
    expect([versionLabel(first), first.state]).toEqual(['go', 'B']);
    expect([versionLabel(second), second.state]).toEqual(['go, continued: next', 'C']);
  });

  it('names a transition again when the run came back to it', () => {
    const go = ev('TRANSITION_MAKE', { transition: 'go', newState: 'A' }, { transactionId: 'a', state: 'A' });
    const saved = ev('STATE_PROCESS_RESULT', { executionMode: 'COMMIT_BEFORE_DISPATCH', success: true }, { transactionId: 'a', state: 'A' });
    const versions = continueRuns([version(1, 'a', 1), version(2, 'b', 2)], [go, go, saved]);
    expect(versions.map(versionLabel)).toEqual(['go', 'go, continued: go']);
  });

  it('names the transition under way when a later processor failed', () => {
    const steps = [
      ev('STATE_MACHINE_START', {}, { transactionId: 'a', state: 'A' }),
      ev('PAUSE_FOR_PROCESSING', { transition: 'go' }, { transactionId: 'a', state: 'A' }),
      ev('STATE_PROCESS_RESULT', { executionMode: 'COMMIT_BEFORE_DISPATCH', success: true }, { transactionId: 'a', state: 'A' }),
      ev('STATE_PROCESS_RESULT', { executionMode: 'COMMIT_BEFORE_DISPATCH', success: false }, { transactionId: 'a', state: 'A' }),
    ].reverse();
    const versions = continueRuns([version(1, 'a', 1), version(2, 'b', 2)], steps);
    expect(versions.map(versionLabel)).toEqual(['go', 'go, continued']);
    expect(versions.map((v) => v.state)).toEqual(['A', 'A']);
  });

  it('leaves every other version as it is', () => {
    const versions = [version(1, 'a', 1), version(2, 'b', 2, { state: 'X', transitions: ['go'] })];
    expect(continueRuns(versions, [ev('STATE_MACHINE_START', {}, { transactionId: 'b' })])).toEqual(versions);
  });
});
