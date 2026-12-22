import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { getInstancesGateway } from '../../api/instances';
import type { AuditEvent, EntityChange } from '../../api/instances';
import type { EntityEnvelopeResponse } from '../../api/instances/InstancesGateway';
import { loadSimpleView } from '../../api/models';
import type { ModelRef } from '../../api/workflows/workflowDocTypes';
import { formatJson, type Json } from './lib/json';
import { parseSimpleView, type Model } from './lib/model';
import { buildVersions, type Version } from './lib/versions';

const AUDIT_PAGE = 1000;
const AUDIT_PAGES = 10;
const MODEL_STALE = 5 * 60 * 1000;
const FIRST_BATCH = 50;
const PARALLEL = 4;
/** The length of the latest version's JSON text stands for bytes. */
const LARGE = 1_000_000;

function isNotFound(error: unknown): boolean {
  return (error as { response?: { status?: number } } | null)?.response?.status === 404;
}

function changesQuery(entityId: string) {
  return {
    queryKey: ['entity', entityId, 'changes'] as const,
    queryFn: (): Promise<EntityChange[]> => getInstancesGateway().loadChanges(entityId, { muteErrors: true }),
    staleTime: 0,
  };
}

function versionQuery(entityId: string, transactionId: string) {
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

async function loadAudit(entityId: string): Promise<AuditEvent[]> {
  const gateway = getInstancesGateway();
  const all: AuditEvent[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < AUDIT_PAGES; page++) {
    const answer = await gateway.loadAuditEvents(entityId, {
      eventType: 'StateMachine', limit: AUDIT_PAGE, cursor, muteErrors: true,
    });
    all.push(...answer.items);
    if (!answer.hasNext || !answer.nextCursor) break;
    cursor = answer.nextCursor;
  }
  return all;
}

export function useEntity(entityId: string, ref: ModelRef | undefined): {
  latest: UseQueryResult<EntityEnvelopeResponse>;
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

  const latest = useQuery({
    queryKey: ['entity', entityId, 'latest'],
    staleTime: 0,
    queryFn: async (): Promise<EntityEnvelopeResponse> => {
      try {
        return await getInstancesGateway().load(entityId, { muteErrors: true });
      } catch (error) {
        if (!isNotFound(error)) throw error;
        // A deleted entity answers 404; its last version can still be read.
        const list = await client.fetchQuery({ ...changesQuery(entityId), staleTime: 10_000 });
        const transactionId = list.some((c) => c.changeType === 'DELETE') ? newestLiveTransaction(list) : undefined;
        if (transactionId === undefined) throw error;
        return client.fetchQuery(versionQuery(entityId, transactionId));
      }
    },
  });

  const events = useQuery({
    queryKey: ['entity', entityId, 'events'],
    queryFn: () => loadAudit(entityId),
    staleTime: 0,
  });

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

  const resolvedRef = ref ?? modelRefOf(latest.data?.meta);
  const model = useQuery({
    queryKey: ['entity', 'model', resolvedRef?.entityName, resolvedRef?.modelVersion],
    enabled: resolvedRef !== undefined,
    staleTime: MODEL_STALE,
    queryFn: async () => parseSimpleView(await loadSimpleView(resolvedRef as ModelRef)),
  });

  const versions = useMemo(
    () => (changes.data ? buildVersions(changes.data, events.data ?? []) : []),
    [changes.data, events.data],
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
    deleted,
    ref: resolvedRef,
    model,
    versions,
    versionsFailed: changes.isError,
    auditFailed: events.isError,
    retryVersions,
  };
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
        const answer = await client.fetchQuery({
          queryKey: ['entity', entityId, 'version', id],
          queryFn: () => getInstancesGateway().load(entityId, { transactionId: id, muteErrors: true }),
          staleTime: Infinity,
          gcTime: Infinity,
        });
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
      const todo = targets.filter((id) => !failedRef.current.has(id));
      // The newest first: it tells how large the entity is.
      const [newest, ...rest] = todo;
      if (newest !== undefined && newest === ids[0]) {
        await fetchOne(newest);
        if (cancelled) return;
        const answer = client.getQueryData<EntityEnvelopeResponse>(['entity', entityId, 'version', newest]);
        const size = answer ? formatJson((answer.data ?? {}) as Json).length : 0;
        if (size > LARGE && !agreed) {
          setTooLarge(size);
          setLoading(false);
          return;
        }
        setTooLarge(undefined);
      } else if (newest !== undefined) {
        rest.unshift(newest);
      }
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
