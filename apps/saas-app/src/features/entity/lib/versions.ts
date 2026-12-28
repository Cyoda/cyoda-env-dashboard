import type { AuditEvent, EntityChange } from '../../../api/instances';
import type { WorkflowDoc } from '../../../api/workflows/workflowDocTypes';
import { getAt, sameValue, type Json } from './json';
import { type Path } from '../../../api/schema/path';

export interface Version {
  /** 1 is the oldest. */
  number: number;
  /** None for a deletion. */
  transactionId?: string;
  /** The transaction of a deletion: its events are there, but no version to load. */
  deletedIn?: string;
  time: string;
  /** Who the change is for. */
  person?: string;
  /** Who made it, when cyoda-go recorded it: another than `person` on a change made on someone's behalf. */
  executedBy?: string;
  kind: 'created' | 'saved' | 'deleted';
  /** Those that fired, in order. */
  transitions: string[];
  /** Undefined: not known (yet). */
  state?: string;
  /** Each transition made, in order: in which workflow, from which state. */
  made?: Made[];
  /** A scheduled transition fired: no save. */
  scheduled?: boolean;
  /** The save named no transition: those listed ran by themselves after it. Known from the workflow (markLoopbacks). */
  loopback?: boolean;
  /**
   * A processor saved the entity on the way: the run of an earlier version went on in this one (continueRuns).
   * `transition` is what that run began with; none: its save named none. `transitions` has only what followed it.
   */
  continues?: { number: number; transition?: string };
}

export interface Made {
  transition: string;
  workflow?: string;
  /** The state it left. */
  from?: string;
}

/** The data of an event; empty when it is not an object. */
export function dataOf(event: AuditEvent): Record<string, unknown> {
  const data = event.data;
  return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

export function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** What the events of one transaction say. They come newest first; `chronological` is the order they happened in. */
function readEvents(events: AuditEvent[]): { transitions: string[]; state?: string; made: Made[]; scheduled: boolean } {
  const chronological = [...events].reverse();
  const transitions: string[] = [];
  const made: Made[] = [];
  let scheduled = false;
  for (const event of chronological) {
    if (event.eventType !== 'TRANSITION_MAKE' && event.eventType !== 'SCHEDULED_TRANSITION_FIRE') continue;
    // A firing is recorded next to the TRANSITION_MAKE of the transition it fired: counted there.
    if (event.eventType === 'SCHEDULED_TRANSITION_FIRE') {
      scheduled = true;
      continue;
    }
    const name = text(dataOf(event).transition);
    if (name === undefined) continue;
    transitions.push(name);
    made.push({ transition: name, workflow: text(dataOf(event).workflowName), from: event.state });
  }
  let state: string | undefined;
  const finish = events.find((e) => e.eventType === 'STATE_MACHINE_FINISH' && text(dataOf(e).state) !== undefined);
  if (finish) state = text(dataOf(finish).state);
  if (state === undefined) {
    state = events.find((e) => e.eventType === 'SCHEDULED_TRANSITION_FIRE' && e.state !== undefined)?.state;
  }
  if (state === undefined) {
    const make = events.find((e) => e.eventType === 'TRANSITION_MAKE' && text(dataOf(e).newState) !== undefined);
    if (make) state = text(dataOf(make).newState);
  }
  return { transitions, state, made, scheduled };
}

/** Oldest first. `changes` and `events` come newest first, as cyoda-go sends them. */
export function buildVersions(changes: EntityChange[], events: AuditEvent[]): Version[] {
  const byTransaction = new Map<string, AuditEvent[]>();
  for (const event of events) {
    const list = byTransaction.get(event.transactionId);
    if (list) list.push(event);
    else byTransaction.set(event.transactionId, [event]);
  }
  // Newest first; a transaction stands at the place of its newest change.
  const groups: { id?: string; changes: EntityChange[]; deleted: boolean }[] = [];
  const open = new Map<string, (typeof groups)[number]>();
  for (const change of changes) {
    if (change.changeType === 'DELETE') {
      groups.push({ changes: [change], deleted: true });
      continue;
    }
    const id = change.transactionId;
    const group = id === '' ? undefined : open.get(id);
    if (group) {
      group.changes.push(change);
    } else {
      const created = { id: id === '' ? undefined : id, changes: [change], deleted: false };
      groups.push(created);
      if (id !== '') open.set(id, created);
    }
  }
  const oldestFirst = groups.reverse();
  return oldestFirst.map((group, i): Version => {
    const newest = group.changes[0];
    const base = { number: i + 1, time: newest.timestamp, person: newest.user, executedBy: newest.executedBy?.id };
    if (group.deleted) return { ...base, kind: 'deleted', transactionId: undefined, deletedIn: newest.transactionId || undefined, transitions: [] };
    const created = group.changes.some((c) => c.changeType === 'CREATE' || c.changeType === 'CREATED');
    const read = group.id === undefined ? undefined : readEvents(byTransaction.get(group.id) ?? []);
    return {
      ...base,
      kind: created ? 'created' : 'saved',
      transactionId: group.id,
      transitions: read?.transitions ?? [],
      state: read?.state,
      made: read?.made,
      scheduled: read?.scheduled,
    };
  });
}

/**
 * Marks the saves that named no transition although transitions ran. cyoda-go says what a save used
 * (`meta.transitionForLatestSave` of the version, by transaction id in `said`): `loopback`, or the
 * transition, which is then the first one made. Where it is not loaded, or says something else, the
 * workflows tell: every transition made is automatic (not `manual`) in the workflow and state it fired
 * from. That can misname a save that named an automatic transition. Without either, or with a
 * transition the workflows do not hold, a version stays as it is. A creation and a scheduled firing
 * are no saves.
 */
export function markLoopbacks(
  versions: Version[],
  workflows: WorkflowDoc[] | undefined,
  said: ReadonlyMap<string, string> = new Map(),
): Version[] {
  const manual = (m: Made): boolean | undefined => {
    if (m.from === undefined) return undefined;
    const workflow = workflows?.find((w) => w.name === m.workflow);
    return workflow?.states[m.from]?.transitions?.find((t) => t.name === m.transition)?.manual;
  };
  const marked = versions.map((v) => {
    if (v.kind !== 'saved' || v.continues || v.scheduled || v.made === undefined || v.made.length === 0) return v;
    const used = v.transactionId === undefined ? undefined : said.get(v.transactionId);
    if (used === 'loopback') return { ...v, loopback: true };
    if (used !== undefined && used === v.made[0].transition) return v;
    return v.made.map(manual).every((k) => k === false) ? { ...v, loopback: true } : v;
  });
  return marked.map((v) =>
    v.continues && marked[v.continues.number - 1]?.loopback ? { ...v, continues: { number: v.continues.number } } : v,
  );
}

/**
 * The transitions the version's save fired, in order, after `loopback` when the save named none; else
 * Created or Deleted; else `loopback`, cyoda-go's own word for a save that names no transition (as its
 * `meta.transitionForLatestSave` says). A version that continues a run says which, then what followed.
 */
export function versionLabel(v: Version): string {
  if (v.continues) {
    const ran = v.transitions.length > 0 ? `: ${v.transitions.join(', ')}` : '';
    return `${v.continues.transition ?? 'loopback'}, continued${ran}`;
  }
  if (v.transitions.length > 0) return v.loopback ? `loopback, then ${v.transitions.join(', ')}` : v.transitions.join(', ');
  if (v.kind === 'created') return 'Created';
  if (v.kind === 'deleted') return 'Deleted';
  return 'loopback';
}

/** The workflow of the newest WORKFLOW_FOUND, else of the newest scheduled firing. Events come newest first. */
export function workflowOf(events: AuditEvent[]): string | undefined {
  for (const type of ['WORKFLOW_FOUND', 'SCHEDULED_TRANSITION_FIRE']) {
    const event = events.find((e) => e.eventType === type && text(dataOf(e).workflowName) !== undefined);
    if (event) return text(dataOf(event).workflowName);
  }
  return undefined;
}

export type Mark = 'changed' | 'same' | 'unknown';

function dataAt(versions: Version[], loaded: ReadonlyMap<string, Json>, index: number): Json | undefined {
  const id = versions[index]?.transactionId;
  return id === undefined ? undefined : loaded.get(id);
}

export function markOf(versions: Version[], loaded: ReadonlyMap<string, Json>, index: number, path: Path): Mark {
  const now = dataAt(versions, loaded, index);
  if (now === undefined) return 'unknown';
  const valueNow = getAt(now, path);
  if (index === 0) return valueNow === undefined ? 'same' : 'changed';
  const before = dataAt(versions, loaded, index - 1);
  if (before === undefined) return 'unknown';
  const valueBefore = getAt(before, path);
  if (valueNow === undefined || valueBefore === undefined) return valueNow === valueBefore ? 'same' : 'changed';
  return sameValue(valueNow, valueBefore) ? 'same' : 'changed';
}

/** The versions that changed the field (or something inside it), newest first. */
export function historyOf(
  versions: Version[],
  loaded: ReadonlyMap<string, Json>,
  path: Path,
): { version: Version; value: Json | undefined }[] {
  const result: { version: Version; value: Json | undefined }[] = [];
  for (let i = versions.length - 1; i >= 0; i--) {
    if (markOf(versions, loaded, i, path) !== 'changed') continue;
    const data = dataAt(versions, loaded, i);
    result.push({ version: versions[i], value: data === undefined ? undefined : getAt(data, path) });
  }
  return result;
}
