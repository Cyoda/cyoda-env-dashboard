import { useQuery } from '@tanstack/react-query';
import { countByState } from '../../api/entityStats';
import type { ModelRef } from '../../api/workflows';

/** How many entities of the model are in each state now. cyoda-go counts per model, not per workflow. */
export function useStateCounts({ entityName, modelVersion }: ModelRef, enabled: boolean) {
  return useQuery({
    queryKey: ['entity-state-counts', entityName, modelVersion],
    queryFn: () => countByState({ entityName, modelVersion }, undefined),
    enabled,
  });
}

export type StateCountsQuery = ReturnType<typeof useStateCounts>;
