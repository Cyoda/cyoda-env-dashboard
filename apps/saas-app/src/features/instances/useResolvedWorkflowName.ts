import { useQuery } from '@tanstack/react-query';
import { getWorkflowGateway, type ModelRef } from '../../api/workflows';

/**
 * Resolves the workflow name for an entity instance. If the URL provides one,
 * uses it directly. Otherwise lists the workflows for the model and returns
 * the first active workflow's name (or the first one if none are active, or
 * undefined if the model has no workflows). `isError` when the list could not
 * be loaded; `retry` asks again.
 */
export function useResolvedWorkflowName(
  modelRef: ModelRef | null,
  urlWorkflowName: string | undefined,
): { workflowName: string | undefined; isLoading: boolean; isError: boolean; retry(): void } {
  const explicit = urlWorkflowName && urlWorkflowName.length > 0 ? urlWorkflowName : undefined;
  const query = useQuery({
    queryKey: ['instances', 'resolve-workflow', modelRef],
    queryFn: () => getWorkflowGateway().listWorkflows(modelRef!),
    enabled: !explicit && modelRef !== null,
  });
  const retry = () => void query.refetch();
  if (explicit) return { workflowName: explicit, isLoading: false, isError: false, retry };
  if (query.isLoading) return { workflowName: undefined, isLoading: true, isError: false, retry };
  if (query.isError) return { workflowName: undefined, isLoading: false, isError: true, retry };
  const list = query.data ?? [];
  const active = list.find((w: any) => w.active) ?? list[0];
  return { workflowName: active?.name, isLoading: false, isError: false, retry };
}
