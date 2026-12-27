/** Counts of entities, from cyoda-go's statistics. */
import axios from './axios';
import type { ModelRef, QueryCondition } from './workflows/workflowDocTypes';

interface Bucket {
  groupKey: Array<{ path: string; value: unknown }>;
  count: number;
}

/** A call whose failure the caller shows, instead of the usual notification. */
const quietly = { muteErrors: true } as unknown as Parameters<typeof axios.post>[2];

const unreadable = () => new Error('cyoda-go answered the count in a form the dashboard cannot read');

interface ModelCount {
  modelName: string;
  modelVersion: number;
  count: number;
}

/** The key of a model in the counts of loadEntityCounts. */
export function countKey(ref: ModelRef): string {
  return JSON.stringify([ref.entityName, ref.modelVersion]);
}

/** The number of entities of every model, by countKey. A model cyoda-go leaves out has none. A failure is the caller's to show. */
export async function loadEntityCounts(): Promise<ReadonlyMap<string, number>> {
  const { data } = await axios.get<ModelCount[]>('/entity/stats', quietly);
  const readable = (m: ModelCount | null) =>
    typeof m?.modelName === 'string' && typeof m.modelVersion === 'number' && typeof m.count === 'number';
  if (!Array.isArray(data) || !data.every(readable)) throw unreadable();
  return new Map(data.map((m) => [countKey({ entityName: m.modelName, modelVersion: m.modelVersion }), m.count]));
}

/**
 * The number of the model's entities in each state, of those matching
 * `condition`; undefined counts them all. A failure is the caller's to show.
 */
export async function countByState(modelRef: ModelRef, condition: QueryCondition | undefined): Promise<Record<string, number>> {
  // cyoda-go refuses a condition of null, so "all" leaves it out.
  const body = condition ? { groupBy: ['state'], condition } : { groupBy: ['state'] };
  const url = `/entity/stats/${encodeURIComponent(modelRef.entityName)}/${modelRef.modelVersion}/query`;
  const { data } = await axios.post<Bucket[]>(url, body, quietly);
  if (!Array.isArray(data) || !data.every((b) => Array.isArray(b?.groupKey) && typeof b.count === 'number')) throw unreadable();
  return Object.fromEntries(data.map((b) => [String(b.groupKey[0]?.value), b.count]));
}

/** The number of the model's entities matching `condition`, in every state. A failure is the caller's to show. */
export async function countMatching(modelRef: ModelRef, condition: QueryCondition): Promise<number> {
  const byState = await countByState(modelRef, condition);
  return Object.values(byState).reduce((sum, n) => sum + n, 0);
}
