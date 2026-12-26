import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { AuditEvent } from '../../../api/instances';
import { loadAudit } from '../useEntity';

/** Whole seconds in milliseconds, and the digits after them: cyoda-go writes up to nine, without the zeros at the end. */
function momentOf(time: string): [number, string] {
  const [, seconds, digits = '', zone] = /^(.*?)(?:\.(\d+))?(Z|[+-]\d\d:?\d\d)?$/.exec(time) ?? [];
  return [Date.parse(`${seconds}${zone ?? ''}`), digits.padEnd(9, '0')];
}

/** Newest first; 0 at the same instant, or when a time cannot be read. */
function newerFirst(a: AuditEvent, b: AuditEvent): number {
  const [aSeconds, aDigits] = momentOf(a.utcTime);
  const [bSeconds, bDigits] = momentOf(b.utcTime);
  if (aSeconds !== bSeconds) return bSeconds - aSeconds || 0;
  return aDigits === bDigits ? 0 : aDigits < bDigits ? 1 : -1;
}

/**
 * Every state machine event of one run, newest first: those of its transactions, oldest transaction first. Nothing
 * is asked without one. While those of another run load there is no data: the events of one version never show
 * under another.
 */
export function useRunEvents(entityId: string, transactionIds: string[]): UseQueryResult<AuditEvent[]> {
  return useQuery({
    // Never the key of the whole entity's events, also without a transaction.
    queryKey: ['entity', entityId, 'events', 'run', transactionIds],
    queryFn: async () => {
      const parts = await Promise.all(transactionIds.map((transactionId) => loadAudit(entityId, { transactionId })));
      // One transaction keeps cyoda-go's own order.
      if (parts.length === 1) return parts[0].items;
      // The sort is stable: at the same instant, the later transaction is newer.
      return parts.reverse().flatMap((part) => part.items).sort(newerFirst);
    },
    enabled: transactionIds.length > 0,
    staleTime: 0,
  });
}
