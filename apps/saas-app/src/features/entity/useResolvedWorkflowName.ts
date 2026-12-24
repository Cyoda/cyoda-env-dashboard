import { useQuery } from '@tanstack/react-query';
import { getWorkflowGateway, type ModelRef } from '../../api/workflows';

/**
 * The workflow to show for an entity. The one its events name, when they name
 * one. Otherwise the model's workflows are listed, and the first active one is
 * taken (or the first one if none is active, or none if the model has no
 * workflow); nothing is asked while `modelRef` is null. `isError` when the
 * list could not be loaded; `retry` asks again.
 */
export function useResolvedWorkflowName(
  modelRef: ModelRef | null,
  named: string | undefined,
): { workflowName: string | undefined; isLoading: boolean; isError: boolean; retry(): void } {
  const explicit = named && named.length > 0 ? named : undefined;
  const query = useQuery({
    queryKey: ['entity', 'resolve-workflow', modelRef],
    queryFn: () => getWorkflowGateway().listWorkflows(modelRef!),
    enabled: !explicit && modelRef !== null,
  });
  const retry = () => void query.refetch();
  if (explicit) return { workflowName: explicit, isLoading: false, isError: false, retry };
  if (query.isLoading) return { workflowName: undefined, isLoading: true, isError: false, retry };
  if (query.isError) return { workflowName: undefined, isLoading: false, isError: true, retry };
  const list = query.data ?? [];
  const active = list.find((w) => w.active) ?? list[0];
  return { workflowName: active?.name, isLoading: false, isError: false, retry };
}
