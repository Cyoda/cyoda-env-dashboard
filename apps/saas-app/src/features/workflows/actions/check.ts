/**
 * Whether an action on a model's workflows leaves an entity stuck (spec 13a).
 *
 * cyoda-go chooses an entity's workflow anew on every call: the first active
 * workflow, in stored order, whose criterion matches, else its built-in
 * default workflow. An entity whose state the chosen workflow does not declare
 * is stuck. So the entities each workflow handles are compared before and
 * after the action. This module decides; runCheck.ts counts and writes.
 */
import type { QueryCondition, WorkflowDoc } from '../../../api/workflows';

export type WorkflowAction =
  | { kind: 'activate'; name: string }
  | { kind: 'deactivate'; name: string }
  | { kind: 'copy'; name: string; newName: string }
  | { kind: 'rename'; name: string; newName: string }
  | { kind: 'import'; workflow: WorkflowDoc };

/**
 * The states of cyoda-go's built-in workflow, "default", as cyoda-go 0.9.1
 * runs it: NONE -NEW-> CREATED, CREATED -UPDATE-> CREATED and
 * CREATED -DELETE-> DELETED. It takes the entities no active workflow chooses.
 */
export const DEFAULT_WORKFLOW_STATES: readonly string[] = ['NONE', 'CREATED', 'DELETED'];

export interface Plan {
  /** The workflow the person names to go ahead. */
  subject: string;
  /** Whether the action makes the subject an active workflow. */
  activates: boolean;
  /** The stored workflows after the action, in stored order. */
  after: WorkflowDoc[];
  /** The one import that does it. `stored`: it sends back only workflows cyoda-go holds. */
  write: { importMode: 'MERGE' | 'REPLACE'; workflows: WorkflowDoc[]; stored: boolean };
}

/** The entities an active workflow, or the default workflow, handles. */
export interface Population {
  /** null: the default workflow. */
  workflow: WorkflowDoc | null;
  /** The entities it handles; undefined: all of them. */
  condition: QueryCondition | undefined;
  /** No entity reaches it: an earlier active workflow without criterion takes them all. */
  empty: boolean;
  /** The first workflow whose criterion holds a function condition, which this population depends on. */
  functionIn?: string;
}

export type Refusal =
  /** The action would take the model from one or more active workflows to none. */
  | { kind: 'no-active' }
  | { kind: 'never-chosen'; workflow: string; catchAll: string };

/** Entities in a state their workflow does not declare. workflow null: the default workflow. */
export interface Stuck {
  workflow: string | null;
  state: string;
  count: number;
}

export interface Verdict {
  refusals: Refusal[];
  stuck: Stuck[];
  /** Entities that could not be counted, because a criterion holds a function condition. */
  notChecked?: { functionIn: string; workflows: Array<string | null> };
}

/** Number of entities per state. */
export type StateCounts = Readonly<Record<string, number>>;

const isActive = (w: WorkflowDoc) => w.active !== false;
const takesAll = (w: WorkflowDoc) => w.criterion === undefined || w.criterion === null;

function find(stored: WorkflowDoc[], name: string): number {
  const i = stored.findIndex((w) => w.name === name);
  if (i < 0) throw new Error(`There is no workflow "${name}" in this model any more.`);
  return i;
}

function free(stored: WorkflowDoc[], name: string): void {
  if (stored.some((w) => w.name === name)) throw new Error(`A workflow named "${name}" already exists.`);
}

const replaced = (list: WorkflowDoc[], i: number, doc: WorkflowDoc) => list.map((w, j) => (j === i ? doc : w));

/**
 * What the action does to the stored workflows, and the import that does it.
 * cyoda-go 0.9.1 keeps a MERGE's existing name in its place and adds a new one
 * at the end; REPLACE stores the list in the order sent.
 */
export function planAction(stored: WorkflowDoc[], action: WorkflowAction): Plan {
  switch (action.kind) {
    case 'activate':
    case 'deactivate': {
      const i = find(stored, action.name);
      const doc = { ...stored[i], active: action.kind === 'activate' };
      return {
        subject: action.name,
        activates: action.kind === 'activate',
        after: replaced(stored, i, doc),
        write: { importMode: 'MERGE', workflows: [doc], stored: true },
      };
    }
    case 'copy': {
      const copy = { ...stored[find(stored, action.name)], name: action.newName, active: false };
      free(stored, action.newName);
      return {
        subject: action.name,
        activates: false,
        after: [...stored, copy],
        write: { importMode: 'MERGE', workflows: [copy], stored: true },
      };
    }
    case 'rename': {
      const i = find(stored, action.name);
      free(stored, action.newName);
      const after = replaced(stored, i, { ...stored[i], name: action.newName });
      return { subject: action.name, activates: false, after, write: { importMode: 'REPLACE', workflows: after, stored: true } };
    }
    case 'import': {
      const doc = action.workflow;
      const i = stored.findIndex((w) => w.name === doc.name);
      return {
        subject: doc.name,
        activates: isActive(doc),
        after: i < 0 ? [...stored, doc] : replaced(stored, i, doc),
        write: { importMode: 'MERGE', workflows: [doc], stored: false },
      };
    }
  }
}

function holdsFunction(condition: unknown): boolean {
  if (!condition || typeof condition !== 'object') return false;
  const c = condition as { type?: unknown; conditions?: unknown };
  return c.type === 'function' || (Array.isArray(c.conditions) && c.conditions.some(holdsFunction));
}

function allOf(conditions: QueryCondition[]): QueryCondition | undefined {
  if (conditions.length === 0) return undefined;
  if (conditions.length === 1) return conditions[0];
  return { type: 'group', operator: 'AND', conditions };
}

const none = (c: QueryCondition): QueryCondition => ({ type: 'group', operator: 'NOT', conditions: [c] });

/**
 * The entities each active workflow handles: those its criterion matches and
 * no criterion of an earlier active workflow does. The rest go to the default
 * workflow, which comes last.
 */
export function populations(workflows: WorkflowDoc[]): Population[] {
  const earlier: QueryCondition[] = [];
  let taken = false;
  let functionIn: string | undefined;
  const result: Population[] = [];
  const add = (workflow: WorkflowDoc | null, own: QueryCondition | undefined) => {
    result.push({
      workflow,
      condition: taken ? undefined : allOf([...(own ? [own] : []), ...earlier.map(none)]),
      empty: taken,
      ...(functionIn && !taken ? { functionIn } : {}),
    });
  };
  for (const w of workflows.filter(isActive)) {
    const own = takesAll(w) ? undefined : w.criterion;
    if (!functionIn && holdsFunction(own)) functionIn = w.name;
    add(w, own);
    if (own) earlier.push(own);
    else taken = true;
  }
  add(null, undefined);
  return result;
}

/** One population's identity, for its count: the same condition means the same entities. */
export function populationKey(condition: QueryCondition | undefined): string {
  return JSON.stringify(condition ?? null);
}

export function refusals(stored: WorkflowDoc[], plan: Plan): Refusal[] {
  const active = plan.after.filter(isActive);
  // A model that has none already runs on the default workflow; an action
  // that leaves it so changes nothing about which workflow is chosen.
  if (active.length === 0 && stored.some(isActive)) return [{ kind: 'no-active' }];
  if (plan.activates) {
    const catchAll = active.slice(0, active.findIndex((w) => w.name === plan.subject)).find(takesAll);
    if (catchAll) return [{ kind: 'never-chosen', workflow: plan.subject, catchAll: catchAll.name }];
  }
  return [];
}

const statesOf = (p: Population): readonly string[] =>
  p.workflow ? Object.keys(p.workflow.states ?? {}) : DEFAULT_WORKFLOW_STATES;

interface Change {
  after: Population;
  /** The same entities before the action, if a workflow had exactly them. */
  before?: Population;
  /** Every state they could be in before is declared after: nothing to count. */
  safe: boolean;
}

/** The populations after the action that someone handles, each with its counterpart before. */
function changes(stored: WorkflowDoc[], plan: Plan): Change[] {
  const before = new Map(populations(stored).filter((p) => !p.empty).map((p) => [populationKey(p.condition), p]));
  return populations(plan.after).filter((p) => !p.empty).map((after) => {
    const same = before.get(populationKey(after.condition));
    const declared = new Set(statesOf(after));
    return { after, before: same, safe: !!same && statesOf(same).every((s) => declared.has(s)) };
  });
}

/** The populations whose entities must be counted by state, each once. */
export function toCount(stored: WorkflowDoc[], plan: Plan): Population[] {
  const seen = new Set<string>();
  return changes(stored, plan)
    .filter((c) => !c.safe && !c.after.functionIn)
    .map((c) => c.after)
    .filter((p) => {
      const key = populationKey(p.condition);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * The verdict on an action. `counts` holds, by populationKey, the entities per
 * state of every population that toCount names.
 */
export function check(stored: WorkflowDoc[], plan: Plan, counts: ReadonlyMap<string, StateCounts>): Verdict {
  const refused = refusals(stored, plan);
  if (refused.length > 0) return { refusals: refused, stuck: [] };

  const stuck: Stuck[] = [];
  const unchecked: Array<string | null> = [];
  let functionIn: string | undefined;
  for (const { after, before, safe } of changes(stored, plan)) {
    if (safe) continue;
    const name = after.workflow?.name ?? null;
    if (after.functionIn) {
      functionIn ??= after.functionIn;
      unchecked.push(name);
      continue;
    }
    const byState = counts.get(populationKey(after.condition));
    if (!byState) throw new Error(`no count for the entities of ${name ?? 'the default workflow'}`);
    const declared = new Set(statesOf(after));
    // Entities the same workflow already did not declare are not this action's doing.
    const declaredBefore = before ? new Set(statesOf(before)) : undefined;
    for (const state of Object.keys(byState).sort()) {
      const count = byState[state];
      if (count > 0 && !declared.has(state) && (!declaredBefore || declaredBefore.has(state))) {
        stuck.push({ workflow: name, state, count });
      }
    }
  }
  return functionIn
    ? { refusals: [], stuck, notChecked: { functionIn, workflows: unchecked } }
    : { refusals: [], stuck };
}
