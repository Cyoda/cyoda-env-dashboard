import { describe, expect, it } from 'vitest';
import { ExactNumber } from '../../../api/exactJson';
import type { AuditEvent } from '../../../api/instances';
import { stateAfter, stepText } from './audit';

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
