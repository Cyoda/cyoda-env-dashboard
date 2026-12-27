/** React Query hooks that read the workflows and the entity models. */

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getEntityModelList } from './index';
import type { EntityModelListItem } from './index';
import { loadEntityCounts } from './entityStats';
import { exportModel, type ExportFormat } from './models';
import { getWorkflowGateway } from './workflows';
import type { ModelRef, WorkflowDoc, WorkflowSummary } from './workflows/workflowDocTypes';

export const queryKeys = {
  workflows: () => ['workflows'] as const,
  workflowsList: (modelRef?: ModelRef | null) =>
    [...queryKeys.workflows(), 'list', modelRef ?? null] as const,
  workflowDoc: (modelRef: ModelRef | null, name: string | undefined) =>
    [...queryKeys.workflows(), 'doc', modelRef, name] as const,
  entityModelList: () => ['entity-model-list'] as const,
  entityCounts: () => ['entity-counts'] as const,
  modelExport: (ref: ModelRef, format: ExportFormat) => ['model-export', format, ref.entityName, ref.modelVersion] as const,
};

export function useWorkflowsList(modelRef: ModelRef | null = null): ReturnType<typeof useQuery<WorkflowSummary[]>> {
  return useQuery<WorkflowSummary[]>({
    queryKey: queryKeys.workflowsList(modelRef),
    queryFn: async () => {
      const gateway = getWorkflowGateway();
      return gateway.listWorkflows(modelRef);
    },
  });
}

export function useWorkflowDoc(modelRef: ModelRef | null, name: string, enabled = true) {
  return useQuery<WorkflowDoc>({
    queryKey: queryKeys.workflowDoc(modelRef, name),
    queryFn: async () => {
      const gateway = getWorkflowGateway();
      return gateway.loadWorkflow(modelRef, name);
    },
    enabled: enabled && !!name,
  });
}

/** The models. `afresh`: a list read before is shown and read again, as a pipeline may have made a model since. */
export function useEntityModelList({ afresh = false }: { afresh?: boolean } = {}) {
  return useQuery<EntityModelListItem[]>({
    queryKey: queryKeys.entityModelList(),
    queryFn: async () => {
      const response = await getEntityModelList();
      return response.data ?? [];
    },
    ...(afresh ? { staleTime: 0 } : {}),
  });
}

/**
 * Whether the environment has a model. A list read before it was asked may be older than the model, so it is
 * read once more before the answer is `missing`. `unknown`: the list could not be read.
 */
export function useModelKnown(ref: ModelRef): 'loading' | 'known' | 'missing' | 'unknown' {
  const [askedAt] = useState(() => Date.now());
  const { data, dataUpdatedAt, isError, isFetching, refetch } = useEntityModelList();
  const has = data?.some((m) => m.modelName === ref.entityName && m.modelVersion === ref.modelVersion) ?? false;
  const old = data !== undefined && !has && !isError && dataUpdatedAt < askedAt;
  useEffect(() => {
    if (old && !isFetching) void refetch();
  }, [old, isFetching, refetch]);
  if (has) return 'known';
  if (isError) return 'unknown';
  return data === undefined || old ? 'loading' : 'missing';
}

/** The number of entities of every model, read afresh. */
export function useEntityCounts() {
  return useQuery<ReadonlyMap<string, number>>({
    queryKey: queryKeys.entityCounts(),
    queryFn: loadEntityCounts,
    staleTime: 0,
  });
}

/** A model as cyoda-go exports it, as text. Read afresh each time it shows: a save or an import may have added fields. */
export function useModelExport(ref: ModelRef, format: ExportFormat) {
  return useQuery<string>({
    queryKey: queryKeys.modelExport(ref, format),
    queryFn: () => exportModel(ref, format),
    staleTime: 0,
  });
}
