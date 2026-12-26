import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { AuditEvent } from '../../../api/instances';
import { loadAudit } from '../useEntity';

/**
 * Every state machine event of one transaction, newest first. Nothing is asked without one. While those of
 * another transaction load there is no data: the events of one version never show under another.
 */
export function useRunEvents(entityId: string, transactionId: string | undefined): UseQueryResult<AuditEvent[]> {
  return useQuery({
    queryKey: ['entity', entityId, 'events', transactionId],
    queryFn: async () => (await loadAudit(entityId, { transactionId })).items,
    enabled: transactionId !== undefined,
    staleTime: 0,
  });
}
