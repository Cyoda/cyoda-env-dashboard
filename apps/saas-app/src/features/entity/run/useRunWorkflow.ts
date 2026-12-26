import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { AuditEvent } from '../../../api/instances';
import { queryKeys } from '../../../api/queries';
import { getWorkflowGateway } from '../../../api/workflows';
import { WorkflowNotFoundError } from '../../../api/workflows/errors';
import type { ModelRef, WorkflowDoc } from '../../../api/workflows/workflowDocTypes';
import { workflowOf } from '../lib/versions';
import { useResolvedWorkflowName } from '../useResolvedWorkflowName';

export type RunWorkflow =
  | { kind: 'loading' }
  | { kind: 'ready'; doc: WorkflowDoc; notice?: 'guessed' | 'guessed without events' }
  /** The model has no workflow of this name any more. */
  | { kind: 'gone'; name: string }
  | { kind: 'none' }
  | { kind: 'no model' }
  | { kind: 'failed'; what: 'events' | 'workflows' | 'workflow'; name?: string; retry(): void };

/** On its way: a query that was never asked for is not. */
const waiting = (query: UseQueryResult<AuditEvent[]>) => query.isPending && query.fetchStatus !== 'idle';
const nameIn = (query: UseQueryResult<AuditEvent[]>) => (query.data ? workflowOf(query.data) : undefined);

/**
 * The workflow to draw for a run: the one its events name, else the one the entity's newest events name, else
 * one of its model, as a guess.
 */
export function useRunWorkflow({ ref, refKnown, runEvents, events }: {
  ref?: ModelRef;
  /** The entity is loaded: without `ref`, it names no model. */
  refKnown: boolean;
  /** Of the shown run. */
  runEvents: UseQueryResult<AuditEvent[]>;
  /** Of the whole entity. */
  events: UseQueryResult<AuditEvent[]>;
}): RunWorkflow {
  const inRun = nameIn(runEvents);
  const settled = !waiting(runEvents) && (inRun !== undefined || !waiting(events));
  const named = settled ? inRun ?? nameIn(events) : undefined;
  // Only once the events have nothing to say, or could not be loaded, is the model asked.
  const guessing = settled && named === undefined;
  const fallback = useResolvedWorkflowName(guessing && ref !== undefined ? ref : null, named);
  const name = named ?? (guessing && !fallback.isError ? fallback.workflowName : undefined);
  const doc = useQuery({
    queryKey: ref && name !== undefined ? queryKeys.workflowDoc(ref, name) : ['workflowDoc', null],
    queryFn: () => getWorkflowGateway().loadWorkflow(ref!, name!),
    enabled: ref !== undefined && name !== undefined,
  });

  if (ref === undefined) return { kind: refKnown ? 'no model' : 'loading' };
  if (!settled || (guessing && fallback.isLoading)) return { kind: 'loading' };
  const eventsFailed = runEvents.isError || events.isError;
  if (name === undefined) {
    if (eventsFailed) {
      const retry = () => {
        if (runEvents.isError) void runEvents.refetch();
        if (events.isError) void events.refetch();
        if (fallback.isError) fallback.retry();
      };
      return { kind: 'failed', what: 'events', retry };
    }
    return fallback.isError ? { kind: 'failed', what: 'workflows', retry: fallback.retry } : { kind: 'none' };
  }
  if (doc.error instanceof WorkflowNotFoundError) return { kind: 'gone', name };
  // One that is loaded stays, also when loading it again fails.
  if (!doc.data) return doc.isError ? { kind: 'failed', what: 'workflow', name, retry: () => void doc.refetch() } : { kind: 'loading' };
  if (named !== undefined) return { kind: 'ready', doc: doc.data };
  return { kind: 'ready', doc: doc.data, notice: eventsFailed ? 'guessed without events' : 'guessed' };
}
