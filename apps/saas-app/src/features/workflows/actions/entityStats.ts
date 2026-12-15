/** Counts of a model's entities, from cyoda-go's grouped statistics. */
import { axios } from '../../../api';
import type { ModelRef, QueryCondition } from '../../../api/workflows/workflowDocTypes';

interface Bucket {
  groupKey: Array<{ path: string; value: unknown }>;
  count: number;
}

/** A call whose failure the caller shows, instead of the usual notification. */
const quietly = { muteErrors: true } as unknown as Parameters<typeof axios.post>[2];

/**
 * The number of the model's entities in each state, of those matching
 * `condition`; undefined counts them all. A failure is the caller's to show.
 */
export async function countByState(modelRef: ModelRef, condition: QueryCondition | undefined): Promise<Record<string, number>> {
  // cyoda-go refuses a condition of null, so "all" leaves it out.
  const body = condition ? { groupBy: ['state'], condition } : { groupBy: ['state'] };
  const url = `/entity/stats/${encodeURIComponent(modelRef.entityName)}/${modelRef.modelVersion}/query`;
  const { data } = await axios.post<Bucket[]>(url, body, quietly);
  if (!Array.isArray(data) || !data.every((b) => Array.isArray(b?.groupKey) && typeof b.count === 'number')) {
    throw new Error('cyoda-go answered the count in a form the dashboard cannot read');
  }
  return Object.fromEntries(data.map((b) => [String(b.groupKey[0]?.value), b.count]));
}
