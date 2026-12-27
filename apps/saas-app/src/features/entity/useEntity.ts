import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { getInstancesGateway } from '../../api/instances';
import type { AuditEvent, EntityChange } from '../../api/instances';
import type { EntityEnvelopeResponse } from '../../api/instances/InstancesGateway';
import { loadSimpleView } from '../../api/models';
import { readStoredWorkflows } from '../../api/workflows/HttpWorkflowGateway';
import type { ModelRef, WorkflowDoc } from '../../api/workflows/workflowDocTypes';
import { formatJson, type Json } from './lib/json';
import { parseSimpleView, type Model } from '../../api/schema/model';
import { continueRuns } from './lib/audit';
import { buildVersions, markLoopbacks, type Version } from './lib/versions';

const AUDIT_PAGE = 1000;
const AUDIT_PAGES = 10;
const MODEL_STALE = 5 * 60 * 1000;
const FIRST_BATCH = 50;
const PARALLEL = 4;
/** The length of the latest version's JSON text stands for bytes. */
const LARGE = 1_000_000;

/** The HTTP status of a failed call, if it got an answer. */
export function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

export function isNotFound(error: unknown): boolean {
  return statusOf(error) === 404;
}

/** The app's tries, but none more for an answer that will not change: not found. */
function retryUnlessNotFound(client: QueryClient): (failures: number, error: Error) => boolean {
  const base = client.getDefaultOptions().queries?.retry;
  return (failures, error) => {
    if (isNotFound(error)) return false;
    if (typeof base === 'function') return base(failures, error);
    if (typeof base === 'number') return failures < base;
    // React Query's own default is three tries.
    return base ?? failures < 3;
  };
}

function changesQuery(entityId: string) {
  return {
    queryKey: ['entity', entityId, 'changes'] as const,
    queryFn: (): Promise<EntityChange[]> => getInstancesGateway().loadChanges(entityId, { muteErrors: true }),
    staleTime: 0,
  };
}

/** The model of an entity, as the page and the review load it. */
export function modelQuery(ref: ModelRef) {
  return {
    queryKey: ['entity', 'model', ref.entityName, ref.modelVersion] as const,
    queryFn: async (): Promise<Model> => parseSimpleView(await loadSimpleView(ref)),
    staleTime: MODEL_STALE,
  };
}

/** The names of the transitions cyoda-go offers on a version, read afresh. */
export function transitionNamesQuery(entityId: string, transactionId: string | undefined) {
  return {
    queryKey: ['entity', entityId, 'transitions', transactionId] as const,
    queryFn: (): Promise<string[]> => getInstancesGateway().loadTransitionNames(entityId),
    staleTime: 0,
  };
}

/** The workflows of a model, as stored, read afresh: what the transitions lead to. */
export function workflowsQuery(ref: ModelRef) {
  return {
    queryKey: ['entity', 'workflows', ref.entityName, ref.modelVersion] as const,
    queryFn: (): Promise<WorkflowDoc[]> => readStoredWorkflows(ref),
    staleTime: 0,
  };
}

/** One version of the entity. A version never changes once written. */
export function versionQuery(entityId: string, transactionId: string) {
  return {
    queryKey: ['entity', entityId, 'version', transactionId] as const,
    queryFn: (): Promise<EntityEnvelopeResponse> =>
      getInstancesGateway().load(entityId, { transactionId, muteErrors: true }),
    // A version never changes once written.
    staleTime: Infinity,
    gcTime: Infinity,
  };
}

/** The newest change that is not a deletion and has a transaction. Changes come newest first. */
function newestLiveTransaction(changes: EntityChange[]): string | undefined {
  return changes.find((c) => c.changeType !== 'DELETE' && c.transactionId !== '')?.transactionId;
}

function modelRefOf(meta: EntityEnvelopeResponse['meta']): ModelRef | undefined {
  const key = meta?.modelKey as { name?: unknown; version?: unknown } | undefined;
  if (key && typeof key.name === 'string' && typeof key.version === 'number') {
    return { entityName: key.name, modelVersion: key.version };
  }
  return undefined;
}

/** The state machine events of an entity, or of one of its transactions, newest first; `cut` when there are more. */
export async function loadAudit(
  entityId: string,
  { transactionId, pages = Infinity }: { transactionId?: string; pages?: number } = {},
): Promise<Audit> {
  const gateway = getInstancesGateway();
  const items: AuditEvent[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < pages; page++) {
    const answer = await gateway.loadAuditEvents(entityId, {
      eventType: 'StateMachine', limit: AUDIT_PAGE, cursor, muteErrors: true, ...(transactionId !== undefined && { transactionId }),
    });
    for (const item of answer.items) items.push(item);
    if (!answer.hasNext || !answer.nextCursor) return { items, cut: false };
    cursor = answer.nextCursor;
  }
  return { items, cut: true };
}

interface Audit {
  items: AuditEvent[];
  cut: boolean;
}
const itemsOf = (audit: Audit) => audit.items;
const cutOf = (audit: Audit) => audit.cut;
const eventsKey = (entityId: string) => ['entity', entityId, 'events'] as const;

/** The events of the entity the page has loaded, newest first; none when it has not. */
export function loadedEvents(client: QueryClient, entityId: string): AuditEvent[] {
  return client.getQueryData<Audit>(eventsKey(entityId))?.items ?? [];
}

/**
 * One entity: its latest version, its versions and events, and its own model,
 * which the entity names (`meta.modelKey`).
 */
export function useEntity(entityId: string): {
  latest: UseQueryResult<EntityEnvelopeResponse>;
  /** The workflow events of the entity, newest first. */
  events: UseQueryResult<AuditEvent[]>;
  /** There are more events than it loads: the oldest are missing. */
  eventsCut: boolean;
  deleted?: Version;
  ref?: ModelRef;
  model: UseQueryResult<Model>;
  versions: Version[];
  versionsFailed: boolean;
  auditFailed: boolean;
  retryVersions(): void;
} {
  const client = useQueryClient();

  const changes = useQuery(changesQuery(entityId));
  const retry = useMemo(() => retryUnlessNotFound(client), [client]);

  const latest = useQuery({
    queryKey: ['entity', entityId, 'latest'],
    staleTime: 0,
    retry,
    queryFn: async (): Promise<EntityEnvelopeResponse> => {
      try {
        return await getInstancesGateway().load(entityId, { muteErrors: true });
      } catch (error) {
        if (!isNotFound(error)) throw error;
        // A deleted entity answers 404; its last version can still be read.
        let list: EntityChange[];
        try {
          list = await client.fetchQuery({ ...changesQuery(entityId), staleTime: 10_000 });
        } catch {
          // Without the versions it stays: not found.
          throw error;
        }
        const transactionId = list.some((c) => c.changeType === 'DELETE') ? newestLiveTransaction(list) : undefined;
        if (transactionId === undefined) throw error;
        return client.fetchQuery(versionQuery(entityId, transactionId));
      }
    },
  });

  const audit = {
    queryKey: eventsKey(entityId),
    queryFn: () => loadAudit(entityId, { pages: AUDIT_PAGES }),
    staleTime: 0,
  };
  const events = useQuery({ ...audit, select: itemsOf });
  const eventsCut = useQuery({ ...audit, select: cutOf }).data ?? false;

  // The changes name a newer version than the one shown: read it once more.
  const askedFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!changes.data || !latest.data || latest.isFetching) return;
    const newest = newestLiveTransaction(changes.data);
    if (newest === undefined || newest === latest.data.meta?.transactionId || askedFor.current === newest) return;
    if (changes.data.some((c) => c.changeType === 'DELETE')) return;
    askedFor.current = newest;
    void latest.refetch();
  }, [changes.data, latest.data, latest.isFetching, latest]);

  // The entity's own model, once the entity is there.
  const resolvedRef = modelRefOf(latest.data?.meta);
  const model = useQuery({
    ...modelQuery(resolvedRef ?? { entityName: '', modelVersion: 0 }),
    enabled: resolvedRef !== undefined,
    retry,
  });

  // Its workflows tell a save that named a transition from one that ran only automatic ones.
  const workflows = useQuery({
    ...workflowsQuery(resolvedRef ?? { entityName: '', modelVersion: 0 }),
    enabled: resolvedRef !== undefined,
  });

  // What cyoda-go says each loaded version's save used: exact, where the workflows only tell.
  const saidText = useSyncExternalStore(
    useCallback((onChange: () => void) => client.getQueryCache().subscribe(onChange), [client]),
    () => saidTransitions(client, entityId),
  );
  const said = useMemo(() => new Map<string, string>(JSON.parse(saidText) as [string, string][]), [saidText]);

  const versions = useMemo(
    () => {
      if (!changes.data) return [];
      const made = events.data ?? [];
      return markLoopbacks(continueRuns(buildVersions(changes.data, made), made), workflows.data, said);
    },
    [changes.data, events.data, workflows.data, said],
  );
  const deleted = useMemo(() => versions.find((v) => v.kind === 'deleted'), [versions]);

  const { refetch: refetchChanges, isError: changesFailed } = changes;
  const { refetch: refetchEvents, isError: eventsFailed } = events;
  const retryVersions = useCallback(() => {
    if (changesFailed) void refetchChanges();
    if (eventsFailed) void refetchEvents();
  }, [changesFailed, eventsFailed, refetchChanges, refetchEvents]);

  return {
    latest,
    events,
    eventsCut,
    deleted,
    ref: resolvedRef,
    model,
    versions,
    versionsFailed: changes.isError,
    auditFailed: events.isError,
    retryVersions,
  };
}

/** The `meta.transitionForLatestSave` of every version loaded, latest included, by transaction id: as JSON, to compare. */
function saidTransitions(client: QueryClient, entityId: string): string {
  const pairs = new Map<string, string>();
  for (const key of ['latest', 'version']) {
    for (const [, answer] of client.getQueriesData<EntityEnvelopeResponse>({ queryKey: ['entity', entityId, key] })) {
      const tx = answer?.meta?.transactionId;
      const used = answer?.meta?.transitionForLatestSave;
      if (typeof tx === 'string' && typeof used === 'string') pairs.set(tx, used);
    }
  }
  return JSON.stringify([...pairs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function useVersion(entityId: string, transactionId: string | undefined): UseQueryResult<EntityEnvelopeResponse> {
  return useQuery({
    ...versionQuery(entityId, transactionId ?? ''),
    enabled: transactionId !== undefined,
  });
}

export function useVersionData(entityId: string, versions: Version[], wanted: boolean): {
  loaded: ReadonlyMap<string, Json>;
  failed: ReadonlySet<string>;
  loading: boolean;
  /** Versions not asked for yet. */
  older: number;
  /** Bytes, when it waits for a yes. */
  tooLarge?: number;
  loadOlder(): void;
  agree(): void;
  retry(): void;
} {
  const client = useQueryClient();
  const [loaded, setLoaded] = useState<ReadonlyMap<string, Json>>(() => new Map());
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [tooLarge, setTooLarge] = useState<number | undefined>(undefined);
  const [agreed, setAgreed] = useState(false);
  const [extra, setExtra] = useState(0);
  const [tick, setTick] = useState(0);
  const failedRef = useRef<Set<string>>(new Set());

  // Newest first, deletions have no data. One more than shown, to compare the oldest of them with.
  const ids = useMemo(
    () => versions.filter((v) => v.transactionId !== undefined).map((v) => v.transactionId as string).reverse(),
    [versions],
  );
  const idsKey = ids.join('\n');
  const asked = Math.min(ids.length, FIRST_BATCH + 1 + extra);

  // A new entity starts empty.
  useEffect(() => {
    failedRef.current = new Set();
    setLoaded(new Map());
    setFailed(new Set());
    setTooLarge(undefined);
    setAgreed(false);
    setExtra(0);
  }, [entityId]);

  useEffect(() => {
    if (!wanted || asked === 0) return undefined;
    let cancelled = false;
    const targets = ids.slice(0, asked);

    const fetchOne = async (id: string): Promise<void> => {
      try {
        const answer = await client.fetchQuery(versionQuery(entityId, id));
        if (cancelled) return;
        const data = (answer.data ?? {}) as Json;
        setLoaded((prev) => (prev.has(id) ? prev : new Map(prev).set(id, data)));
        if (failedRef.current.delete(id)) setFailed(new Set(failedRef.current));
      } catch {
        if (cancelled) return;
        failedRef.current.add(id);
        setFailed(new Set(failedRef.current));
      }
    };

    const run = async (): Promise<void> => {
      setLoading(true);
      // The newest first: it tells how large the entity is. Without it, nothing else loads.
      const newest = ids[0];
      if (failedRef.current.has(newest)) {
        setLoading(false);
        return;
      }
      await fetchOne(newest);
      if (cancelled) return;
      const answer = client.getQueryData<EntityEnvelopeResponse>(versionQuery(entityId, newest).queryKey);
      if (!answer) {
        setLoading(false);
        return;
      }
      const size = formatJson((answer.data ?? {}) as Json).length;
      if (size > LARGE && !agreed) {
        setTooLarge(size);
        setLoading(false);
        return;
      }
      setTooLarge(undefined);
      const rest = targets.slice(1).filter((id) => !failedRef.current.has(id));
      const queue = rest;
      const worker = async (): Promise<void> => {
        while (!cancelled) {
          const id = queue.shift();
          if (id === undefined) return;
          await fetchOne(id);
        }
      };
      await Promise.all(Array.from({ length: PARALLEL }, worker));
      if (!cancelled) setLoading(false);
    };
    void run();
    return () => {
      cancelled = true;
    };
    // `ids` is covered by idsKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, entityId, idsKey, asked, agreed, tick, client]);

  const loadOlder = useCallback(() => setExtra((n) => n + FIRST_BATCH), []);
  const agree = useCallback(() => setAgreed(true), []);
  const retry = useCallback(() => {
    failedRef.current = new Set();
    setFailed(new Set());
    setTick((n) => n + 1);
  }, []);

  return { loaded, failed, loading, older: Math.max(0, ids.length - asked), tooLarge, loadOlder, agree, retry };
}
