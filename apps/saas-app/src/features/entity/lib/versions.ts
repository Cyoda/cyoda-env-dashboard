import type { AuditEvent, EntityChange } from '../../../api/instances';
import { sameValue, type Json } from './json';
import { getAt, type Path } from './path';

export interface Version {
  /** 1 is the oldest. */
  number: number;
  /** None for a deletion. */
  transactionId?: string;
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
}

function dataOf(event: AuditEvent): Record<string, unknown> {
  const data = event.data;
  return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** What the events of one transaction say. They come newest first; `chronological` is the order they happened in. */
function readEvents(events: AuditEvent[]): { transitions: string[]; state?: string } {
  const chronological = [...events].reverse();
  const transitions: string[] = [];
  for (const event of chronological) {
    if (event.eventType !== 'TRANSITION_MAKE' && event.eventType !== 'SCHEDULED_TRANSITION_FIRE') continue;
    const name = text(dataOf(event).transition);
    if (name !== undefined) transitions.push(name);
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
  return { transitions, state };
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
    if (group.deleted) return { ...base, kind: 'deleted', transactionId: undefined, transitions: [] };
    const created = group.changes.some((c) => c.changeType === 'CREATE' || c.changeType === 'CREATED');
    const read = group.id === undefined ? { transitions: [], state: undefined } : readEvents(byTransaction.get(group.id) ?? []);
    return { ...base, kind: created ? 'created' : 'saved', transactionId: group.id, transitions: read.transitions, state: read.state };
  });
}

/**
 * The transitions the version's save fired, in order; else Created or Deleted; else `loopback`, cyoda-go's
 * own word for a save that names no transition (as its `meta.transitionForLatestSave` says).
 */
export function versionLabel(v: Version): string {
  if (v.transitions.length > 0) return v.transitions.join(', ');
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
