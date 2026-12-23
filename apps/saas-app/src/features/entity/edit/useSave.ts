import { useCallback } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { getInstancesGateway, type AuditEvent } from '../../../api/instances';
import { isStale, problemOf, type CyodaProblem } from '../../../api/cyodaProblem';
import type { ModelRef } from '../../../api/workflows/workflowDocTypes';
import { SESSION_QUERY_KEY, type SessionInfo } from '../../../auth/session';
import { changesOf, compare } from '../lib/compare';
import type { Json } from '../lib/json';
import { parseFieldPath, parseMisfits } from '../lib/misfits';
import type { Path } from '../lib/path';
import { buildVersions, type Version } from '../lib/versions';
import { versionQuery } from '../useEntity';

export type SaveResult =
  | { kind: 'saved'; transactionId: string }
  /**
   * Somebody else saved, before or during this save. `by`: the newest version
   * after the loaded one, if the versions could be read. `partly`: part of this
   * save may have stayed, as a processor can commit before it is called; true
   * also when that cannot be told, so the text must say "may".
   */
  | { kind: 'stale'; by?: Version; partly: boolean }
  /** cyoda-go refused; nothing was saved. `path` when cyoda-go names the field. */
  | { kind: 'refused'; detail: string; path?: Path; code?: string }
  /** No answer, or one that does not tell whether it was saved. */
  | { kind: 'unknown'; detail?: string }
  /**
   * Before a save that may change the model: nothing was sent, because there
   * is a newer version, the transition is no longer offered, or the check
   * itself failed (`detail`: why, as cyoda-go or the browser said).
   */
  | { kind: 'not sent'; reason: 'newer version' | 'transition gone' }
  | { kind: 'not sent'; reason: 'check failed'; detail?: string };

/**
 * After an unknown outcome: is there a newer version, and by whom? For one by
 * this person, `same` tells whether it holds exactly the data that was sent.
 */
export type SavedCheck =
  | { kind: 'none' }
  | { kind: 'mine'; version: Version; same: boolean }
  | { kind: 'other'; version: Version };

export interface SaveHow {
  data: Json;
  /** The transaction id of the version the edit started from. */
  loaded: string;
  /** None: save without a transition (the loopback). */
  transition?: string;
  /** The data does not fit the model, so the save may change it. */
  changesModel: boolean;
}

/** Answers that do not tell whether the save went through. */
function isUnknown(error: unknown): boolean {
  if (!isAxiosError(error)) return true;
  const status = error.response?.status;
  return status === undefined || status >= 500;
}

function refusal({ detail, code, fieldPath }: CyodaProblem): SaveResult {
  const text = detail ?? '';
  let path = fieldPath === undefined ? undefined : parseFieldPath(fieldPath);
  if (path === undefined) {
    // cyoda-go's detail starts with its code: "VALIDATION_FAILED: Validation failed: zz: ...".
    const withoutCode = code !== undefined && text.startsWith(`${code}: `) ? text.slice(code.length + 2) : text;
    const { placed } = parseMisfits(withoutCode);
    if (placed.length === 1) path = placed[0].path;
  }
  const result: SaveResult = { kind: 'refused', detail: text };
  if (path !== undefined) result.path = path;
  if (code !== undefined) result.code = code;
  return result;
}

/** The person of a version is this session's person; undefined when it cannot be told. */
function mine(person: string | undefined, session: SessionInfo | undefined): boolean | undefined {
  const me = session?.person;
  if (person === undefined || me === undefined) return undefined;
  return person === me.displayName || person === me.id;
}

/**
 * The versions after the loaded one, read afresh. Throws when they cannot be
 * read, or the loaded one is not among them.
 */
async function newerThan(client: QueryClient, entityId: string, loaded: string): Promise<Version[]> {
  const changes = await client.fetchQuery({
    queryKey: ['entity', entityId, 'changes'],
    queryFn: () => getInstancesGateway().loadChanges(entityId, { muteErrors: true }),
    staleTime: 0,
  });
  const events = client.getQueryData<AuditEvent[]>(['entity', entityId, 'events']) ?? [];
  const versions = buildVersions(changes, events);
  const at = versions.findIndex((v) => v.transactionId === loaded);
  if (at === -1) throw new Error('The version the edit started from is not among the versions.');
  return versions.slice(at + 1);
}

/** Who saved since the loaded version, from the versions as they are now. */
async function staleness(client: QueryClient, entityId: string, loaded: string): Promise<SaveResult> {
  let newer: Version[];
  try {
    newer = await newerThan(client, entityId, loaded);
  } catch {
    return { kind: 'stale', partly: true };
  }
  const session = client.getQueryData<SessionInfo>(SESSION_QUERY_KEY);
  const partly = newer.length === 0 || newer.some((v) => mine(v.person, session) !== false);
  const by = newer[newer.length - 1];
  return by === undefined ? { kind: 'stale', partly } : { kind: 'stale', by, partly };
}

/**
 * After a save whose outcome is unknown: the newest version after the loaded
 * one, and whether this session's person saved it. A version by this person
 * is loaded and compared with what was sent: a name alone does not tell that
 * it is this save. It reads; it never saves. Throws when the versions, or that
 * version, cannot be read.
 */
export function useCheckSaved(entityId: string): (loaded: string, sent: Json) => Promise<SavedCheck> {
  const client = useQueryClient();
  return useCallback(
    async (loaded: string, sent: Json): Promise<SavedCheck> => {
      const newer = await newerThan(client, entityId, loaded);
      const newest = newer[newer.length - 1];
      if (newest === undefined) return { kind: 'none' };
      const session = client.getQueryData<SessionInfo>(SESSION_QUERY_KEY);
      if (mine(newest.person, session) !== true || newest.transactionId === undefined) return { kind: 'other', version: newest };
      const stored = await client.fetchQuery(versionQuery(entityId, newest.transactionId));
      const same = changesOf(compare(sent, (stored.data ?? {}) as Json)).length === 0;
      return { kind: 'mine', version: newest, same };
    },
    [client, entityId],
  );
}

/**
 * Before a save that may change the model: is the loaded version still the
 * latest, and is the transition still offered? Undefined when it may be sent.
 */
async function checkFirst(entityId: string, how: SaveHow): Promise<SaveResult | undefined> {
  const gateway = getInstancesGateway();
  try {
    const [latest, names] = await Promise.all([
      gateway.load(entityId, { muteErrors: true }),
      how.transition === undefined ? Promise.resolve(undefined) : gateway.loadTransitionNames(entityId),
    ]);
    if (latest.meta?.transactionId !== how.loaded) return { kind: 'not sent', reason: 'newer version' };
    if (names !== undefined && !names.includes(how.transition as string)) return { kind: 'not sent', reason: 'transition gone' };
    return undefined;
  } catch (error) {
    // Not sent: what stopped the check is the reason.
    const { detail } = problemOf(error);
    return detail === undefined ? { kind: 'not sent', reason: 'check failed' } : { kind: 'not sent', reason: 'check failed', detail };
  }
}

/**
 * Saves an edited entity with `If-Match`, so that it goes through only on the
 * version the edit started from. It never sends again by itself. After every
 * outcome but `unknown` the entity is loaded again, so the page shows what is
 * stored; when the save may change the model, the model is loaded again after
 * every outcome.
 */
export function useSave(entityId: string, ref: ModelRef): (how: SaveHow) => Promise<SaveResult> {
  const client = useQueryClient();
  return useCallback(
    async (how: SaveHow): Promise<SaveResult> => {
      const reloadEntity = () => {
        for (const part of ['latest', 'changes', 'events']) {
          void client.invalidateQueries({ queryKey: ['entity', entityId, part] });
        }
      };
      let result: SaveResult;
      try {
        result = (how.changesModel ? await checkFirst(entityId, how) : undefined) ?? (await send(entityId, how));
        if (result.kind !== 'unknown') reloadEntity();
        if (result.kind === 'stale') result = await staleness(client, entityId, how.loaded);
      } finally {
        if (how.changesModel) {
          await client.invalidateQueries({ queryKey: ['entity', 'model', ref.entityName, ref.modelVersion] });
        }
      }
      return result;
    },
    [client, entityId, ref.entityName, ref.modelVersion],
  );
}

async function send(entityId: string, how: SaveHow): Promise<SaveResult> {
  try {
    const { transactionId } = await getInstancesGateway().save(entityId, how.data, how.loaded, how.transition);
    return { kind: 'saved', transactionId };
  } catch (error) {
    const problem = problemOf(error);
    if (isUnknown(error)) return problem.detail === undefined ? { kind: 'unknown' } : { kind: 'unknown', detail: problem.detail };
    if (isStale(error)) return { kind: 'stale', partly: true };
    return refusal(problem);
  }
}
