/**
 * The calls around the check: read the stored workflows, count the entities
 * the check needs, and, when the person goes ahead, read the workflows again
 * and write only if they are still the ones checked.
 */
import { importWorkflows, readStoredWorkflows } from '../../../api/workflows/HttpWorkflowGateway';
import { countByState } from '../../../api/entityStats';
import type { ModelRef, WorkflowDoc } from '../../../api/workflows';
import { check, planAction, populationKey, refusals, toCount, type Plan, type Verdict, type WorkflowAction } from './check';

export interface Checked {
  modelRef: ModelRef;
  /** The stored workflows the verdict is about. */
  stored: WorkflowDoc[];
  plan: Plan;
  verdict: Verdict;
}

/** A read or a count failed, so there is no verdict: not a pass. */
export class CheckIncompleteError extends Error {
  constructor(detail: string) {
    super(`The check could not be completed: ${detail}`);
    this.name = 'CheckIncompleteError';
  }
}

export class WorkflowsChangedError extends Error {
  constructor() {
    super('The workflows of this model changed since the check. Nothing was written. Check again.');
    this.name = 'WorkflowsChangedError';
  }
}

/** cyoda-go's own words for a failed call, if it gave any. */
export function problemText(err: unknown): string {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' && detail ? detail : (err as Error)?.message ?? String(err);
}

export async function checkAction(modelRef: ModelRef, action: WorkflowAction): Promise<Checked> {
  let stored: WorkflowDoc[];
  try {
    stored = await readStoredWorkflows(modelRef);
  } catch (err) {
    throw new CheckIncompleteError(problemText(err));
  }
  const plan = planAction(stored, action);
  if (refusals(stored, plan).length > 0) return { modelRef, stored, plan, verdict: check(stored, plan, new Map()) };

  let counts: Map<string, Record<string, number>>;
  try {
    const counted = await Promise.all(
      toCount(stored, plan).map(async (p) => [populationKey(p.condition), await countByState(modelRef, p.condition)] as const),
    );
    counts = new Map(counted);
  } catch (err) {
    throw new CheckIncompleteError(problemText(err));
  }
  return { modelRef, stored, plan, verdict: check(stored, plan, counts) };
}

export async function writeChecked(checked: Checked): Promise<void> {
  let now: WorkflowDoc[];
  try {
    now = await readStoredWorkflows(checked.modelRef);
  } catch (err) {
    throw new Error(`The workflows could not be read again before writing: ${problemText(err)}. Nothing was written.`);
  }
  // Numbers keep their text both times (api/exactJson.ts), so equal text means unchanged.
  if (JSON.stringify(now) !== JSON.stringify(checked.stored)) throw new WorkflowsChangedError();
  try {
    await importWorkflows(checked.modelRef, checked.plan.write);
  } catch (err) {
    throw new Error(`cyoda-go did not take the change: ${problemText(err)}`);
  }
}
