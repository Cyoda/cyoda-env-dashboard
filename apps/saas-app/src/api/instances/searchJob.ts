/**
 * Searches that run in the background in cyoda-go: submit, ask the status, read the result page by page,
 * cancel. A search with conditions has no limit on its matches this way; a direct search is refused past
 * 1,000.
 *
 * Spec: docs/superpowers/specs/2026-12-16-entity-viewer-design.md §7
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { axios } from '..';
import { problemOf } from '../cyodaProblem';
import { exactResponse, parseExact, type Json } from '../exactJson';
import type { ModelRef } from '../workflows/workflowDocTypes';
import type { EntitySummary } from './InstancesGateway';

/** An entity of a result, with its data, every digit kept. */
export interface FoundEntity extends EntitySummary {
  data: Json;
}

export interface SearchStatus {
  state: 'running' | 'done' | 'failed' | 'cancelled' | 'expired';
  /** The matches, once done. */
  count: number;
  millis: number;
  /** Why cyoda-go failed the search. */
  reason?: string;
}

export interface SearchPage {
  items: FoundEntity[];
  total: number;
}

/** The caller shows what went wrong: no global notice. */
const muted = { muteErrors: true } as Record<string, unknown>;
type Config = Parameters<typeof axios.get>[1];

const JOB_NOT_FOUND = 'SEARCH_JOB_NOT_FOUND';

/** cyoda-go no longer has the search: it never existed, or it has expired. */
export function isExpired(error: unknown): boolean {
  const { status, code } = problemOf(error);
  return status === 404 && code === JOB_NOT_FOUND;
}

const jobPath = (jobId: string) => `/search/async/${encodeURIComponent(jobId)}`;

/**
 * Submits the search and answers the id of its job. The condition goes as JSON with every digit
 * (an ExactNumber writes its own text). The sort goes as cyoda-go's repeated `sort` parameters
 * (`@creationDate:desc`, `$.customer.city:asc`), in their order. A full queue (503 SEARCH_QUEUE_FULL)
 * rejects like any failure.
 */
export async function startSearch(ref: ModelRef, condition: unknown, sort: readonly string[] = []): Promise<string> {
  const query = sort.map((s) => `sort=${encodeURIComponent(s)}`).join('&');
  const url = `/search/async/${encodeURIComponent(ref.entityName)}/${ref.modelVersion}${query ? `?${query}` : ''}`;
  const response = await axios.post<unknown>(url, condition, muted as Config);
  const jobId = response.data;
  if (typeof jobId !== 'string' || jobId === '') throw new Error('cyoda-go did not answer the id of the search.');
  return jobId;
}

const STATES: Record<string, SearchStatus['state']> = {
  RUNNING: 'running',
  SUCCESSFUL: 'done',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  NOT_FOUND: 'expired', // Cyoda Cloud's word for the 404
};

const count = (value: unknown): number => {
  const n = Number(String(value ?? 0));
  return Number.isFinite(n) ? n : 0;
};

/** The status of a search. A search cyoda-go no longer has is `expired`. */
export async function searchStatus(jobId: string): Promise<SearchStatus> {
  let body: Record<string, unknown>;
  try {
    body = (await axios.get<Record<string, unknown>>(`${jobPath(jobId)}/status`, muted as Config)).data ?? {};
  } catch (error) {
    if (isExpired(error)) return { state: 'expired', count: 0, millis: 0 };
    throw error;
  }
  const state = STATES[String(body.searchJobStatus)];
  if (state === undefined) throw new Error(`cyoda-go answered an unknown status: ${String(body.searchJobStatus)}.`);
  const status: SearchStatus = { state, count: count(body.entitiesCount), millis: count(body.calculationTimeMillis) };
  if (typeof body.failureReason === 'string') status.reason = body.failureReason;
  return status;
}

interface ResultBody {
  content?: { data?: Json; meta?: Record<string, unknown> }[];
  page?: { totalElements?: unknown };
}

/** A page of a finished search, from 0; the data keeps every digit. */
export async function searchPage(jobId: string, page: number, size: number, ref: ModelRef): Promise<SearchPage> {
  const response = await axios.get<ResultBody>(jobPath(jobId), {
    ...exactResponse,
    ...muted,
    params: { pageSize: size, pageNumber: page },
  } as Config);
  const body = response.data ?? {};
  const items = (body.content ?? []).map((envelope): FoundEntity => ({
    entityId: String(envelope.meta?.id ?? ''),
    entityName: ref.entityName,
    modelVersion: ref.modelVersion,
    state: String(envelope.meta?.state ?? ''),
    creationDate: envelope.meta?.creationDate as string | undefined,
    lastUpdateTime: envelope.meta?.lastUpdateTime as string | undefined,
    data: envelope.data ?? null,
  }));
  return { items, total: count(body.page?.totalElements) };
}

/** Stops a search. One that has ended already (400) or is gone (404) needs no stopping. */
export async function cancelSearch(jobId: string): Promise<void> {
  try {
    await axios.put(`${jobPath(jobId)}/cancel`, undefined, muted as Config);
  } catch (error) {
    const { status } = problemOf(error);
    if (status === 400 || isExpired(error)) return;
    throw error;
  }
}

/** The first status is asked after FIRST_POLL ms, the next ones each GROWTH times later, at most MAX_POLL ms. */
const FIRST_POLL = 300;
const GROWTH = 1.5;
const MAX_POLL = 3000;

export interface SearchJob {
  state: 'idle' | 'running' | 'done' | 'failed' | 'expired';
  /** Why it failed. */
  detail?: string;
  /** Seconds since the search was started, by the page's clock; they stop when it ends. */
  seconds: number;
  /** The matches, once done. */
  total?: number;
  /** Runs the same search anew. */
  again(): void;
  /** For useSearchPage: the job of this run, once cyoda-go named it, and its model. */
  jobId?: string;
  ref?: ModelRef;
  /** For useSearchPage: cyoda-go no longer has the result of this job. */
  expire(jobId: string): void;
}

interface Run {
  /** The search and run it belongs to. */
  key: string;
  run: number;
  jobId?: string;
  state: 'running' | 'done' | 'failed' | 'expired';
  detail?: string;
  seconds: number;
  total?: number;
}

/**
 * Stops a search nobody watches any longer. A failure is ignored: the page has left it or shows something
 * else, so there is nobody to tell, and cyoda-go drops the job when it expires.
 */
function cancelUnwatched(jobId: string): void {
  cancelSearch(jobId).catch(() => {});
}

/**
 * Runs a search in the background while the page shows it. A new model, condition (compared by its JSON
 * text, every digit) or sort starts a new search and cancels the one that runs; so does leaving the page. A search
 * that is done, failed or expired is not cancelled. Each run starts clean: nothing of an earlier one shows.
 *
 * `sort` is cyoda-go's sort, as in startSearch.
 *
 * `resume` is the job of an earlier run of this search, with the same sort, for a page that comes back to it: its status is read
 * instead of a new search. Done, it shows at once; gone, it has expired; failed or cancelled, the search runs
 * anew. Only the first run uses it: Search again starts a new search.
 */
export function useSearchJob(ref?: ModelRef, condition?: unknown, resume?: string, sort: readonly string[] = []): SearchJob {
  const key = ref && condition !== undefined ? JSON.stringify([ref.entityName, ref.modelVersion, condition, sort]) : undefined;
  const [run, setRun] = useState(0);
  // Read when a run starts, not a reason to start one.
  const resumeRef = useRef(resume);
  resumeRef.current = resume;
  const [current, setCurrent] = useState<Run | undefined>(undefined);
  // Until the effect writes the first news of a search, it runs.
  const shown: Run | undefined =
    key === undefined ? undefined : current?.key === key && current.run === run ? current : { key, run, state: 'running', seconds: 0 };

  useEffect(() => {
    if (key === undefined) return;
    // The key holds the search, numbers as they were written.
    const [entityName, modelVersion, searched, sorts] = parseExact(key) as [string, number, unknown, string[]];
    const started = Date.now();
    const secondsNow = () => Math.floor((Date.now() - started) / 1000);
    const mine = (r: Run | undefined): r is Run => r?.key === key && r.run === run;
    const resumed = run === 0 ? resumeRef.current : undefined;
    let left = false;
    let jobId: string | undefined = resumed;
    // As far as cyoda-go told: only then is it cancelled. A job taken up is running once its status says so.
    let running = resumed === undefined;
    let resuming = resumed !== undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = FIRST_POLL;
    let failedCalls = 0;

    const update = (patch: Partial<Run>) => {
      if (left) return;
      setCurrent((before) => ({ ...(mine(before) ? before : { key, run, state: 'running' as const, seconds: 0 }), ...patch }));
    };
    const clock = setInterval(() => update({ seconds: secondsNow() }), 1000);
    const end = (patch: Partial<Run>) => {
      running = false;
      clearInterval(clock);
      update({ ...patch, seconds: secondsNow() });
    };

    const schedule = () => {
      timer = setTimeout(poll, delay);
      delay = Math.min(Math.round(delay * GROWTH), MAX_POLL);
    };
    async function poll() {
      let status: SearchStatus;
      try {
        status = await searchStatus(jobId!);
      } catch (error) {
        if (left) return;
        failedCalls += 1;
        if (failedCalls < 2) {
          schedule();
          return;
        }
        // The search is not watched any longer: it is stopped, and can be run again.
        cancelUnwatched(jobId!);
        end({ state: 'failed', detail: problemOf(error).detail ?? 'The status of the search could not be read.' });
        return;
      }
      if (left) return; // the answer of a search the page has left
      failedCalls = 0;
      if (resuming) {
        resuming = false;
        if (status.state === 'failed' || status.state === 'cancelled') {
          // Its result is of no use: the search runs anew.
          jobId = undefined;
          running = true;
          update({ jobId: undefined });
          submit();
          return;
        }
        if (status.state === 'running') running = true;
      }
      switch (status.state) {
        case 'running':
          schedule();
          return;
        case 'done':
          end({ state: 'done', total: status.count });
          return;
        case 'failed':
          end({ state: 'failed', detail: status.reason ?? 'The search failed.' });
          return;
        case 'cancelled':
          end({ state: 'failed', detail: 'The search was cancelled.' });
          return;
        case 'expired':
          end({ state: 'expired' });
      }
    }

    function submit() {
      // React's StrictMode runs this twice in development: the first search is cancelled once its id is known.
      startSearch({ entityName, modelVersion }, searched, sorts).then(
        (id) => {
          if (left) {
            cancelUnwatched(id);
            return;
          }
          jobId = id;
          update({ jobId: id });
          schedule();
        },
        (error) => {
          end({ state: 'failed', detail: problemOf(error).detail ?? 'The search could not be started.' });
        },
      );
    }

    if (resumed !== undefined) {
      update({ jobId: resumed });
      void poll();
    } else {
      submit();
    }

    return () => {
      left = true;
      clearTimeout(timer);
      clearInterval(clock);
      if (running && jobId !== undefined) cancelUnwatched(jobId);
      // The same search may come back later: it starts clean then.
      setCurrent((before) => (mine(before) ? undefined : before));
    };
  }, [key, run]);

  const expire = useCallback((jobId: string) => {
    setCurrent((before) => (before?.jobId === jobId && before.state === 'done' ? { ...before, state: 'expired' } : before));
  }, []);

  return {
    state: shown?.state ?? 'idle',
    detail: shown?.detail,
    seconds: shown?.seconds ?? 0,
    total: shown?.total,
    again: () => setRun((r) => r + 1),
    jobId: shown?.jobId,
    ref: shown && ref,
    expire,
  };
}

/** A page of the result of a search, from 0. It loads once the search is done; an expired result expires the search. */
export function useSearchPage(job: SearchJob, n: number, size: number): UseQueryResult<SearchPage> {
  const { jobId, ref, expire } = job;
  const query = useQuery({
    queryKey: ['searchJob', jobId, n, size],
    queryFn: () => searchPage(jobId!, n, size, ref!),
    enabled: job.state === 'done' && jobId !== undefined && ref !== undefined,
    // A result does not change: it is read as at the time of the search.
    staleTime: Infinity,
    retry: (failures, error) => failures < 1 && !isExpired(error),
  });
  const expired = isExpired(query.error);
  useEffect(() => {
    if (expired && jobId !== undefined) expire(jobId);
  }, [expired, jobId, expire]);
  return query;
}
