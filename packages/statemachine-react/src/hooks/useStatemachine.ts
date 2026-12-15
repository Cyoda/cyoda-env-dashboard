/** React Query hooks that read the workflows and the entity models. */

import { useQuery } from '@tanstack/react-query';
import { getEntityModelList } from '@cyoda/http-api-react';
import type { EntityModelListItem } from '@cyoda/http-api-react';
import { getWorkflowGateway } from '../gateways';
import type { ModelRef, WorkflowDoc, WorkflowSummary } from '../gateways/workflowDocTypes';

// Query Keys
export const statemachineKeys = {
  all: ['statemachine'] as const,
  workflows: () => [...statemachineKeys.all, 'workflows'] as const,
  workflowsList: (modelRef?: ModelRef | null) =>
    [...statemachineKeys.workflows(), 'list', modelRef ?? null] as const,
  workflowDoc: (modelRef: ModelRef | null, name: string | undefined) =>
    [...statemachineKeys.workflows(), 'doc', modelRef, name] as const,
  entityModelList: () => [...statemachineKeys.all, 'entity-model-list'] as const,
};

export function useWorkflowsList(modelRef: ModelRef | null = null): ReturnType<typeof useQuery<WorkflowSummary[]>> {
  return useQuery<WorkflowSummary[]>({
    queryKey: statemachineKeys.workflowsList(modelRef),
    queryFn: async () => {
      const gateway = getWorkflowGateway();
      return gateway.listWorkflows(modelRef);
    },
  });
}

export function useWorkflowDoc(modelRef: ModelRef | null, name: string, enabled = true) {
  return useQuery<WorkflowDoc>({
    queryKey: statemachineKeys.workflowDoc(modelRef, name),
    queryFn: async () => {
      const gateway = getWorkflowGateway();
      return gateway.loadWorkflow(modelRef, name);
    },
    enabled: enabled && !!name,
  });
}

export function useEntityModelList() {
  return useQuery<EntityModelListItem[]>({
    queryKey: statemachineKeys.entityModelList(),
    queryFn: async () => {
      const response = await getEntityModelList();
      return response.data ?? [];
    },
  });
}
