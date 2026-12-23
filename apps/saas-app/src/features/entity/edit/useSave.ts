import { useCallback } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { getInstancesGateway, type AuditEvent, type EntityChange } from '../../../api/instances';
import { isStale, problemOf, type CyodaProblem } from '../../../api/cyodaProblem';
import type { ModelRef } from '../../../api/workflows/workflowDocTypes';
import { SESSION_QUERY_KEY, type SessionInfo } from '../../../auth/session';
import type { Json } from '../lib/json';
import { parseFieldPath, parseMisfits } from '../lib/misfits';
import type { Path } from '../lib/path';
import { buildVersions, type Version } from '../lib/versions';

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
  /** The check before a save that may change the model failed; nothing was sent. */
  | { kind: 'not sent'; reason: 'newer version' | 'transition gone' };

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

/** Who saved since the loaded version, from the versions as they are now. */
async function staleness(client: QueryClient, entityId: string, loaded: string): Promise<SaveResult> {
  let changes: EntityChange[];
  try {
    changes = await client.fetchQuery({
      queryKey: ['entity', entityId, 'changes'],
      queryFn: () => getInstancesGateway().loadChanges(entityId, { muteErrors: true }),
      staleTime: 0,
    });
  } catch {
    return { kind: 'stale', partly: true };
  }
  const events = client.getQueryData<AuditEvent[]>(['entity', entityId, 'events']) ?? [];
  const versions = buildVersions(changes, events);
  const at = versions.findIndex((v) => v.transactionId === loaded);
  const newer = at === -1 ? versions : versions.slice(at + 1);
  const session = client.getQueryData<SessionInfo>(SESSION_QUERY_KEY);
  const partly = at === -1 || newer.length === 0 || newer.some((v) => mine(v.person, session) !== false);
  const by = newer[newer.length - 1];
  return by === undefined ? { kind: 'stale', partly } : { kind: 'stale', by, partly };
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
    const { detail, code } = problemOf(error);
    return code === undefined ? { kind: 'refused', detail: detail ?? '' } : { kind: 'refused', detail: detail ?? '', code };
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
