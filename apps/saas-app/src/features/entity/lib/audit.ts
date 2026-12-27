/**
 * What the state machine audit says, decided without drawing it. cyoda-go adds event types over time: a type
 * that is not known, or data without a field that is needed, falls back to the event's own `details`.
 */
import type { AuditEvent } from '../../../api/instances';
import { dataOf, text, type Made, type Version } from './versions';

export interface StepText {
  what: string;
  why?: string;
}

/** The latest time a Date can hold. */
const MAX_TIME = 8.64e15;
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
      return about('scheduled', Math.abs(at) <= MAX_TIME ? `For ${time(at)}` : undefined);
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

export interface Run {
  /** The transaction it started in; empty for a version that names none. Its later versions have their own. */
  transactionId: string;
  /** Oldest first: cyoda-go's order, reversed. Empty when it has none. */
  steps: AuditEvent[];
  /** The versions it made, oldest first. None: the entity stayed as it was. */
  versions: Version[];
}

/** When it was, to compare; a time that cannot be read is after all others. */
const whenOf = (time: string | undefined): number => {
  const ms = time === undefined ? NaN : Date.parse(time);
  return Number.isNaN(ms) ? Infinity : ms;
};

/** The transaction of a version, or of the deletion. */
export const transactionOf = (version: Version): string | undefined => version.transactionId ?? version.deletedIn;

/** A processor that saves the entity before it is called: when it succeeds, the run goes on in another transaction. */
const commits = (event: AuditEvent): boolean =>
  event.eventType === 'STATE_PROCESS_RESULT' && dataOf(event).executionMode === 'COMMIT_BEFORE_DISPATCH' && dataOf(event).success === true;
const starts = (event: AuditEvent): boolean =>
  event.eventType === 'STATE_MACHINE_START' || event.eventType === 'SCHEDULED_TRANSITION_FIRE';

/**
 * The runs of the state machine, oldest first. `events` come newest first, as useEntity has them. The versions
 * keep their own order; events that made no version go to their place by time, after a version of the same time.
 *
 * A run whose processors saved the entity on the way has several versions, one more for each such processor that
 * succeeded. The later ones hold the transitions made after it, or no events; none has a start of its own, and
 * the finish is with the first. Recorded from cyoda-go 0.9.1: splitRun.fixture.json.
 */
export function runsOf(versions: Version[], events: AuditEvent[]): Run[] {
  const committed = new Map<string, number>();
  const started = new Set<string>();
  for (const event of events) {
    if (commits(event)) committed.set(event.transactionId, (committed.get(event.transactionId) ?? 0) + 1);
    if (starts(event)) started.add(event.transactionId);
  }
  const byTransaction = new Map<string, Run>();
  const runs: Run[] = [];
  // How many versions the last run has still to come.
  let toCome = 0;
  for (const version of versions) {
    const id = transactionOf(version) ?? '';
    const known = id === '' ? undefined : byTransaction.get(id);
    if (known) {
      known.versions.push(version);
      continue;
    }
    const last = runs[runs.length - 1];
    if (toCome > 0 && id !== '' && version.kind === 'saved' && !started.has(id)) {
      last.versions.push(version);
      byTransaction.set(id, last);
      toCome += (committed.get(id) ?? 0) - 1;
      continue;
    }
    toCome = committed.get(id) ?? 0;
    const run: Run = { transactionId: id, steps: [], versions: [version] };
    runs.push(run);
    if (id !== '') byTransaction.set(id, run);
  }
  const unmatched: Run[] = [];
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    let run = byTransaction.get(event.transactionId);
    if (!run) {
      run = { transactionId: event.transactionId, steps: [], versions: [] };
      byTransaction.set(event.transactionId, run);
      unmatched.push(run);
    }
    run.steps.push(event);
  }
  // Each goes before the first version that is later. The sort is stable: at the same time, cyoda-go's order.
  const waiting = unmatched
    .map((run) => ({ run, at: whenOf(run.steps[0].utcTime) }))
    .sort((a, b) => (a.at === b.at ? 0 : a.at - b.at));
  const out: Run[] = [];
  let next = 0;
  for (const run of runs) {
    const at = whenOf(run.versions[0].time);
    while (next < waiting.length && waiting[next].at < at) out.push(waiting[next++].run);
    out.push(run);
  }
  for (; next < waiting.length; next++) out.push(waiting[next].run);
  return out;
}

/** Each transition these steps made, in order. */
const madeIn = (steps: AuditEvent[]): Made[] =>
  steps.flatMap((step) => {
    const transition = step.eventType === 'TRANSITION_MAKE' ? text(dataOf(step).transition) : undefined;
    return transition === undefined ? [] : [{ transition, workflow: text(dataOf(step).workflowName), from: step.state }];
  });

/**
 * The versions of a run that saved the entity on the way, each with its own state and transitions. The events of
 * its transaction do not say them: the finish of the whole run is with the first version. Each processor that
 * succeeded names the state the entity was saved in; the last version is where the run stopped.
 */
export function continueRuns(versions: Version[], events: AuditEvent[]): Version[] {
  const changed = new Map<Version, Version>();
  for (const { versions: saved, steps } of runsOf(versions, events)) {
    if (saved.length < 2) continue;
    const saves = steps.flatMap((step, i) => (commits(step) ? [i] : []));
    if (saves.length === 0) continue;
    const finish = [...steps].reverse().find((step) => step.eventType === 'STATE_MACHINE_FINISH');
    const last = steps[steps.length - 1];
    const end = (finish && text(dataOf(finish).state)) ?? text(dataOf(last).newState) ?? last.state;
    const all = madeIn(steps);
    // Without one that was made, the one whose processors were called.
    const paused = steps.find((step) => step.eventType === 'PAUSE_FOR_PROCESSING');
    const began = all[0]?.transition ?? (paused && text(dataOf(paused).transition));
    saved.forEach((version, i) => {
      if (version.kind === 'deleted' || i > saves.length) return;
      const state = i < saves.length ? steps[saves[i]].state : end;
      const before = i === 0 ? 0 : madeIn(steps.slice(0, saves[i - 1])).length;
      const made = all.slice(before, i < saves.length ? madeIn(steps.slice(0, saves[i])).length : undefined);
      if (i > 0) {
        // What the run began with is named once.
        const followed = before === 0 ? made.slice(1) : made;
        changed.set(version, {
          ...version, state, made, transitions: followed.map((m) => m.transition), continues: { number: saved[0].number, transition: began },
        });
        return;
      }
      // Saved before its first transition was made: that one is under way.
      const named = made.length > 0 ? made : all.slice(0, 1);
      const transitions = named.length > 0 ? named.map((m) => m.transition) : began === undefined ? [] : [began];
      changed.set(version, { ...version, state, made: named, transitions });
    });
  }
  return changed.size === 0 ? versions : versions.map((version) => changed.get(version) ?? version);
}

/** The runs without a version after `run` and before the next one with a version. */
export function laterRuns(runs: Run[], run: Run): Run[] {
  const from = runs.indexOf(run) + 1;
  if (from === 0) return [];
  const next = runs.findIndex((r, i) => i >= from && r.versions.length > 0);
  return runs.slice(from, next < 0 ? undefined : next);
}

export type RunPath = { kind: 'path'; states: string[] } | { kind: 'none' } | { kind: 'uncertain' };

/**
 * The states a run went through, by its transitions. cyoda-go does not promise the order of events of the same
 * instant, so there is a path only when each transition starts where the one before led to.
 */
export function pathOf(steps: AuditEvent[]): RunPath {
  const states: string[] = [];
  for (const step of steps) {
    if (step.eventType !== 'TRANSITION_MAKE') continue;
    const from = filled(step.state);
    const to = filled(dataOf(step).newState);
    if (from === undefined || to === undefined) return { kind: 'uncertain' };
    if (states.length === 0) states.push(from);
    else if (states[states.length - 1] !== from) return { kind: 'uncertain' };
    states.push(to);
  }
  return states.length === 0 ? { kind: 'none' } : { kind: 'path', states };
}

/**
 * Whether a run may have more versions than `run` has, when older events than those in `runs` are not loaded.
 * `steps` are all events of the run's own transactions; `run` is undefined when the versions are not known.
 */
export function mayBePart(runs: Run[], run: Run | undefined, steps: AuditEvent[]): boolean {
  // From the first start that is loaded, the runs are whole.
  if (run && runs.slice(0, runs.indexOf(run)).some((r) => r.steps.some(starts))) return false;
  if (steps.filter(commits).length > (run?.versions.length ?? 1) - 1) return true;
  return !steps.some(starts) && (run === undefined || run.versions[0]?.kind === 'saved');
}

/** `2`, `2 and 4`, `2, 4 and 6` */
export const listed = (numbers: number[]): string =>
  numbers.length < 2 ? numbers.join() : `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`;
