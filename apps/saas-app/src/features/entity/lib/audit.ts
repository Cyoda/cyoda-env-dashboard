/**
 * What the state machine audit says, decided without drawing it. cyoda-go adds event types over time: a type
 * that is not known, or data without a field that is needed, falls back to the event's own `details`.
 */
import type { AuditEvent } from '../../../api/instances';
import { dataOf, text } from './versions';

export interface StepText {
  what: string;
  why?: string;
}

const CHANGED = 'The entity had changed since it was read.';

/** Text that says something. */
const filled = (value: unknown): string | undefined => text(value) || undefined;

/** The words of a step, or undefined when its type is not known or its data lacks what they need. */
function wordsOf(event: AuditEvent, time: (ms: number) => string): StepText | undefined {
  const data = dataOf(event);
  const transition = filled(data.transition);
  const workflow = filled(data.workflowName);
  const reason = filled(data.reason);
  const details = filled(event.details);
  const state = filled(event.state);
  const about = (what: string, why?: string): StepText | undefined =>
    transition === undefined ? undefined : { what: `${transition} ${what}`, why };
  switch (event.eventType) {
    case 'STATE_MACHINE_START':
      return { what: 'Started', why: state && `From ${state}` };
    case 'WORKFLOW_FOUND':
      return workflow === undefined ? undefined : { what: `Workflow ${workflow} chosen` };
    case 'WORKFLOW_SKIP':
      return workflow === undefined ? undefined : { what: `Workflow ${workflow} passed over`, why: reason };
    case 'TRANSITION_MAKE': {
      const to = filled(data.newState);
      return transition === undefined || state === undefined || to === undefined
        ? undefined
        : { what: `${transition}: ${state} → ${to}` };
    }
    case 'TRANSITION_NOT_MATCH_CRITERION':
      return about('did not run', reason);
    case 'TRANSITION_NOT_FOUND':
      return about('could not be made', details);
    case 'TRANSITION_ABORTED': {
      const why = reason === 'ENTITY_MODIFIED' ? CHANGED : reason;
      return about('stopped', why) ?? { what: 'The save stopped', why };
    }
    case 'PAUSE_FOR_PROCESSING': {
      const names = Array.isArray(data.processNames) ? data.processNames.filter((n) => filled(n) !== undefined) : [];
      return names.length === 0 ? undefined : { what: `Processors to run: ${names.join(', ')}`, why: transition };
    }
    case 'STATE_PROCESS_RESULT': {
      const name = filled(data.processorName);
      if (name === undefined || typeof data.success !== 'boolean') return undefined;
      const why = [data.success ? undefined : filled(data.failReason), filled(data.executionMode)].filter(Boolean).join(' · ');
      return { what: `Processor ${name} ${data.success ? 'finished' : 'failed'}`, why: why || undefined };
    }
    case 'STATE_MACHINE_FINISH': {
      const end = stateAfter(event);
      const stop = data.stopReason as { description?: unknown } | null | undefined;
      return end === undefined ? undefined : { what: `Stopped in ${end}`, why: filled(stop?.description) };
    }
    case 'SCHEDULED_TRANSITION_ARM': {
      // May be an ExactNumber.
      const at = data.scheduledTime === undefined || data.scheduledTime === null ? NaN : Number(String(data.scheduledTime));
      return about('scheduled', Number.isFinite(at) ? `For ${time(at)}` : undefined);
    }
    case 'SCHEDULED_TRANSITION_FIRE': {
      const from = filled(data.sourceState);
      return about('fired by its schedule', from && `From ${from}`);
    }
    case 'SCHEDULED_TRANSITION_EXPIRE':
      return about('expired', reason ?? details);
    case 'SCHEDULED_TRANSITION_CANCEL':
      return about('was cancelled', reason ?? details);
    case 'SCHEDULED_TRANSITION_FAIL':
      return about('failed', reason ?? details);
    default:
      return undefined;
  }
}

/** What happened in a step, and why where cyoda-go says it. `time` writes a scheduled time. */
export function stepText(event: AuditEvent, time: (ms: number) => string): StepText {
  return wordsOf(event, time) ?? { what: filled(event.details) ?? filled(event.eventType) ?? 'Unknown event' };
}

/** The state a step left the entity in: for a transition that was made, the one it led to. */
export function stateAfter(event: AuditEvent): string | undefined {
  const data = dataOf(event);
  if (event.eventType === 'TRANSITION_MAKE') return filled(data.newState);
  if (event.eventType === 'STATE_MACHINE_FINISH') return filled(data.state) ?? filled(event.state);
  return filled(event.state);
}
