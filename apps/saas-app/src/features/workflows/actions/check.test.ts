import { describe, it, expect } from 'vitest';
import {
  DEFAULT_WORKFLOW_STATES,
  check,
  planAction,
  populationKey,
  populations,
  refusals,
  toCount,
  type Plan,
  type StateCounts,
  type WorkflowAction,
} from './check';
import type { QueryCondition, WorkflowDoc } from '../../../api/workflows';

const simple = (field: string, value: unknown): QueryCondition =>
  ({ type: 'simple', jsonPath: `$.${field}`, operatorType: 'EQUALS', value });
const not = (c: QueryCondition): QueryCondition => ({ type: 'group', operator: 'NOT', conditions: [c] });
const and = (...conditions: QueryCondition[]): QueryCondition => ({ type: 'group', operator: 'AND', conditions });
const fn: QueryCondition = { type: 'function', function: { name: 'is-vip', config: { calculationNodesTags: 'vip' } } };

function wf(name: string, states: string[], options: { active?: boolean; criterion?: QueryCondition | null } = {}): WorkflowDoc {
  const doc: WorkflowDoc = {
    version: '1.5',
    name,
    initialState: states[0],
    active: options.active ?? true,
    states: Object.fromEntries(states.map((s) => [s, {}])),
  };
  if (options.criterion !== undefined) doc.criterion = options.criterion as QueryCondition;
  return doc;
}

/** Counts per population, by the population's condition. */
const counts = (...entries: Array<[QueryCondition | undefined, StateCounts]>) =>
  new Map(entries.map(([condition, byState]) => [populationKey(condition), byState]));

const names = (plan: Plan) => plan.after.map((w) => [w.name, w.active]);

describe('planAction: the workflows after an action, and the import that makes them', () => {
  const stored = [wf('a', ['Open']), wf('b', ['Open'], { active: false }), wf('c', ['Open'], { criterion: simple('k', 1) })];

  it('activates and deactivates in place, sending back only that workflow', () => {
    const activate = planAction(stored, { kind: 'activate', name: 'b' });
    expect(names(activate)).toEqual([['a', true], ['b', true], ['c', true]]);
    expect(activate.write).toEqual({ importMode: 'MERGE', workflows: [{ ...stored[1], active: true }], stored: true });
    expect(activate.subject).toBe('b');

    const deactivate = planAction(stored, { kind: 'deactivate', name: 'a' });
    expect(names(deactivate)).toEqual([['a', false], ['b', false], ['c', true]]);
    expect(deactivate.write).toEqual({ importMode: 'MERGE', workflows: [{ ...stored[0], active: false }], stored: true });
  });

  it('copies to the end, inactive, whatever the source', () => {
    const plan = planAction(stored, { kind: 'copy', name: 'a', newName: 'a2' });
    expect(names(plan)).toEqual([['a', true], ['b', false], ['c', true], ['a2', false]]);
    expect(plan.write).toEqual({ importMode: 'MERGE', workflows: [{ ...stored[0], name: 'a2', active: false }], stored: true });
    expect(plan.subject).toBe('a');
  });

  it('renames in place by writing the whole list in its order', () => {
    const plan = planAction(stored, { kind: 'rename', name: 'a', newName: 'z' });
    expect(names(plan)).toEqual([['z', true], ['b', false], ['c', true]]);
    expect(plan.write).toEqual({ importMode: 'REPLACE', workflows: [{ ...stored[0], name: 'z' }, stored[1], stored[2]], stored: true });
  });

  it('imports a workflow of a stored name in its place, and a new one at the end, as the file has it', () => {
    const replacing = wf('b', ['Open', 'Done']);
    const plan = planAction(stored, { kind: 'import', workflow: replacing });
    expect(plan.after).toEqual([stored[0], replacing, stored[2]]);
    expect(plan.write).toEqual({ importMode: 'MERGE', workflows: [replacing], stored: false });
    expect(plan.subject).toBe('b');

    const added = wf('new', ['Open']);
    expect(planAction(stored, { kind: 'import', workflow: added }).after).toEqual([...stored, added]);
  });

  it('takes a workflow without "active" for an active one, as cyoda-go does', () => {
    const { active: _ignored, ...withoutActive } = wf('n', ['Open'], { active: false });
    const plan = planAction(stored, { kind: 'import', workflow: withoutActive as WorkflowDoc });
    expect(populations(plan.after).map((p) => p.workflow?.name ?? null)).toContain('n');
  });

  it('refuses a name that is gone, and a new name that is taken', () => {
    expect(() => planAction(stored, { kind: 'activate', name: 'x' })).toThrow('There is no workflow "x" in this model any more.');
    expect(() => planAction(stored, { kind: 'copy', name: 'a', newName: 'c' })).toThrow('A workflow named "c" already exists.');
    expect(() => planAction(stored, { kind: 'rename', name: 'a', newName: 'b' })).toThrow('A workflow named "b" already exists.');
  });
});

describe('populations: which entities each active workflow handles', () => {
  it('gives each active workflow its criterion and none of the earlier ones, and the rest to the default', () => {
    const k1 = simple('k', 1);
    const k2 = simple('k', 2);
    const result = populations([wf('a', ['S'], { criterion: k1 }), wf('off', ['S'], { active: false, criterion: k2 }), wf('b', ['S'], { criterion: k2 })]);
    expect(result).toEqual([
      { workflow: expect.objectContaining({ name: 'a' }), condition: k1, empty: false },
      { workflow: expect.objectContaining({ name: 'b' }), condition: and(k2, not(k1)), empty: false },
      { workflow: null, condition: and(not(k1), not(k2)), empty: false },
    ]);
  });

  it('lets a workflow without criterion take every entity left, so that nothing reaches what follows it', () => {
    const k1 = simple('k', 1);
    const result = populations([wf('a', ['S'], { criterion: k1 }), wf('all', ['S'], { criterion: null }), wf('late', ['S'], { criterion: simple('k', 2) })]);
    expect(result.map((p) => [p.workflow?.name ?? null, p.condition, p.empty])).toEqual([
      ['a', k1, false],
      ['all', not(k1), false],
      ['late', undefined, true],
      [null, undefined, true],
    ]);
  });

  it('gives every entity to the first workflow when it has no criterion', () => {
    expect(populations([wf('all', ['S'])])).toEqual([
      { workflow: expect.objectContaining({ name: 'all' }), condition: undefined, empty: false },
      { workflow: null, condition: undefined, empty: true },
    ]);
  });

  it('gives every entity to the default workflow when no workflow is active', () => {
    expect(populations([wf('off', ['S'], { active: false })])).toEqual([{ workflow: null, condition: undefined, empty: false }]);
  });

  it('marks every population that depends on a function condition, from the first such criterion on', () => {
    const k1 = simple('k', 1);
    const inGroup = and(k1, not(fn));
    const result = populations([wf('a', ['S'], { criterion: k1 }), wf('f', ['S'], { criterion: inGroup }), wf('b', ['S'], { criterion: simple('k', 2) })]);
    expect(result.map((p) => [p.workflow?.name ?? null, p.functionIn])).toEqual([['a', undefined], ['f', 'f'], ['b', 'f'], [null, 'f']]);
  });
});

describe('refusals', () => {
  it('refuses an action that takes the model from active workflows to none', () => {
    const stored = [wf('only', ['Open']), wf('off', ['Open'], { active: false })];
    const plan = planAction(stored, { kind: 'deactivate', name: 'only' });
    expect(refusals(stored, plan)).toEqual([{ kind: 'no-active' }]);
    expect(check(stored, plan, new Map())).toEqual({ refusals: [{ kind: 'no-active' }], stuck: [] });
  });

  describe('in a model that has no active workflow, and so runs on the default workflow', () => {
    const stored = [wf('off', ['Open'], { active: false })];

    it.each<[string, WorkflowAction]>([
      ['a copy', { kind: 'copy', name: 'off', newName: 'off2' }],
      ['a rename', { kind: 'rename', name: 'off', newName: 'renamed' }],
      ['an import of an inactive workflow', { kind: 'import', workflow: wf('new', ['Open'], { active: false }) }],
      ['an import of an inactive version of its workflow', { kind: 'import', workflow: wf('off', ['Closed'], { active: false }) }],
    ])('allows %s, which changes nothing about which workflow is chosen', (_, action) => {
      const plan = planAction(stored, action);
      expect(refusals(stored, plan)).toEqual([]);
      // The default workflow keeps every entity: nothing to count, nothing new to judge.
      expect(toCount(stored, plan)).toEqual([]);
      expect(check(stored, plan, new Map())).toEqual({ refusals: [], stuck: [] });
    });

    it('allows the same in a model with no workflow at all', () => {
      const plan = planAction([], { kind: 'import', workflow: wf('new', ['Open'], { active: false }) });
      expect(refusals([], plan)).toEqual([]);
      expect(check([], plan, new Map())).toEqual({ refusals: [], stuck: [] });
    });

    it('checks an activation as usual: the default workflow\'s entities would be left in its states', () => {
      const plan = planAction(stored, { kind: 'activate', name: 'off' });
      expect(refusals(stored, plan)).toEqual([]);
      expect(toCount(stored, plan).map((p) => [p.workflow?.name ?? null, p.condition])).toEqual([['off', undefined]]);
      expect(check(stored, plan, counts([undefined, { CREATED: 2 }]))).toEqual({
        refusals: [],
        stuck: [{ workflow: 'off', state: 'CREATED', count: 2 }],
      });
    });
  });

  it('refuses to activate a workflow that an earlier active one without criterion always comes before', () => {
    const stored = [wf('all', ['Open']), wf('later', ['Open'], { active: false, criterion: simple('k', 1) })];
    const plan = planAction(stored, { kind: 'activate', name: 'later' });
    expect(refusals(stored, plan)).toEqual([{ kind: 'never-chosen', workflow: 'later', catchAll: 'all' }]);
  });

  it('refuses to import an active workflow behind a catch-all, and lets in an inactive one', () => {
    const stored = [wf('all', ['Open'])];
    expect(refusals(stored, planAction(stored, { kind: 'import', workflow: wf('new', ['Open']) })))
      .toEqual([{ kind: 'never-chosen', workflow: 'new', catchAll: 'all' }]);
    expect(refusals(stored, planAction(stored, { kind: 'import', workflow: wf('new', ['Open'], { active: false }) }))).toEqual([]);
  });

  it('does not try to prove a criterion always true: only a missing one takes every entity', () => {
    const stored = [wf('wide', ['Open'], { criterion: { type: 'group', operator: 'AND', conditions: [] } }), wf('later', ['Open'], { active: false })];
    expect(refusals(stored, planAction(stored, { kind: 'activate', name: 'later' }))).toEqual([]);
  });
});

describe('check: entities left in a state their workflow does not declare', () => {
  it('names the entities that deactivating one of two leaves in a state the other does not declare', () => {
    const k = simple('kind', 'review');
    const stored = [wf('reviewed', ['Open', 'Review', 'Done'], { criterion: k }), wf('plain', ['Open', 'Done'])];
    const plan = planAction(stored, { kind: 'deactivate', name: 'reviewed' });
    expect(refusals(stored, plan)).toEqual([]);
    expect(toCount(stored, plan)).toEqual([expect.objectContaining({ workflow: expect.objectContaining({ name: 'plain' }), condition: undefined })]);

    const verdict = check(stored, plan, counts([undefined, { Open: 4, Review: 3, Done: 1 }]));
    expect(verdict).toEqual({ refusals: [], stuck: [{ workflow: 'plain', state: 'Review', count: 3 }] });
  });

  it('names the entities in a state that an imported version drops', () => {
    const stored = [wf('orders', ['Open', 'Shipped', 'Closed'])];
    const plan = planAction(stored, { kind: 'import', workflow: wf('orders', ['Open', 'Closed']) });
    expect(toCount(stored, plan).map((p) => p.condition)).toEqual([undefined]);
    const verdict = check(stored, plan, counts([undefined, { Open: 1, Shipped: 2, Closed: 0 }]));
    expect(verdict.stuck).toEqual([{ workflow: 'orders', state: 'Shipped', count: 2 }]);
  });

  it('leaves out entities that were already in a state the same workflow did not declare before', () => {
    const stored = [wf('orders', ['Open', 'Shipped'])];
    const plan = planAction(stored, { kind: 'import', workflow: wf('orders', ['Open']) });
    const verdict = check(stored, plan, counts([undefined, { Open: 1, Shipped: 2, Lost: 7 }]));
    expect(verdict.stuck).toEqual([{ workflow: 'orders', state: 'Shipped', count: 2 }]);
  });

  it('counts the entities the default workflow hands to an activated workflow, in the default workflow\'s states', () => {
    expect(DEFAULT_WORKFLOW_STATES).toEqual(['NONE', 'CREATED', 'DELETED']);
    const k = simple('k', 1);
    const stored = [wf('some', ['Open'], { criterion: k }), wf('rest', ['Open'], { active: false })];
    const plan = planAction(stored, { kind: 'activate', name: 'rest' });
    expect(toCount(stored, plan).map((p) => [p.workflow?.name ?? null, p.condition])).toEqual([['rest', not(k)]]);
    const verdict = check(stored, plan, counts([not(k), { CREATED: 5, DELETED: 1 }]));
    expect(verdict.stuck).toEqual([
      { workflow: 'rest', state: 'CREATED', count: 5 },
      { workflow: 'rest', state: 'DELETED', count: 1 },
    ]);
  });

  it('names the default workflow when entities go back to it', () => {
    const k = simple('k', 1);
    const stored = [wf('some', ['Open'], { criterion: k }), wf('all', ['Open'])];
    const plan = planAction(stored, { kind: 'deactivate', name: 'all' });
    const verdict = check(stored, plan, counts([not(k), { Open: 2, CREATED: 1 }]));
    expect(verdict.stuck).toEqual([{ workflow: null, state: 'Open', count: 2 }]);
  });

  it('needs no count and finds nothing for a rename, which keeps the order', () => {
    const stored = [wf('a', ['Open'], { criterion: simple('k', 1) }), wf('b', ['Open'])];
    const plan = planAction(stored, { kind: 'rename', name: 'a', newName: 'first' });
    expect(plan.after.map((w) => w.name)).toEqual(['first', 'b']);
    expect(toCount(stored, plan)).toEqual([]);
    expect(check(stored, plan, new Map())).toEqual({ refusals: [], stuck: [] });
  });

  it('needs no count and finds nothing for a copy, which changes no entity\'s workflow', () => {
    const stored = [wf('a', ['Open'], { criterion: simple('k', 1) }), wf('b', ['Open'])];
    const plan = planAction(stored, { kind: 'copy', name: 'b', newName: 'b2' });
    expect(toCount(stored, plan)).toEqual([]);
    expect(check(stored, plan, new Map())).toEqual({ refusals: [], stuck: [] });
  });

  it('needs no count for a workflow that keeps its entities and every state', () => {
    const stored = [wf('orders', ['Open'])];
    const plan = planAction(stored, { kind: 'import', workflow: wf('orders', ['Open', 'Archived']) });
    expect(toCount(stored, plan)).toEqual([]);
  });

  it('counts each population once', () => {
    const k = simple('k', 1);
    const stored = [wf('a', ['Open'], { criterion: k }), wf('b', ['Open'])];
    const plan = planAction(stored, { kind: 'import', workflow: wf('a', ['Other'], { criterion: k }) });
    expect(toCount(stored, plan).map((p) => p.condition)).toEqual([k]);
  });

  it('says which workflows it could not check because a criterion holds a function condition', () => {
    const stored = [wf('vip', ['Open'], { criterion: fn }), wf('orders', ['Open', 'Shipped']), wf('spare', ['Open'], { active: false })];
    const plan = planAction(stored, { kind: 'import', workflow: wf('orders', ['Open']) });
    expect(toCount(stored, plan)).toEqual([]);
    expect(check(stored, plan, new Map())).toEqual({
      refusals: [],
      stuck: [],
      notChecked: { functionIn: 'vip', workflows: ['orders'] },
    });
  });

  it('still counts what comes before a function criterion', () => {
    const k = simple('k', 1);
    const stored = [wf('first', ['Open', 'Old'], { criterion: k }), wf('vip', ['Open'], { criterion: fn }), wf('rest', ['Open'])];
    const plan = planAction(stored, { kind: 'import', workflow: wf('first', ['Open'], { criterion: k }) });
    expect(toCount(stored, plan).map((p) => p.condition)).toEqual([k]);
    expect(check(stored, plan, counts([k, { Old: 1 }]))).toEqual({ refusals: [], stuck: [{ workflow: 'first', state: 'Old', count: 1 }] });
  });

  it('finds nothing to check behind a function criterion when nothing changes there', () => {
    const stored = [wf('vip', ['Open'], { criterion: fn }), wf('rest', ['Open'])];
    expect(check(stored, planAction(stored, { kind: 'copy', name: 'rest', newName: 'r2' }), new Map())).toEqual({ refusals: [], stuck: [] });
  });

  it('treats a model with no workflow as one whose entities are all on the default workflow', () => {
    const plan = planAction([], { kind: 'import', workflow: wf('first', ['Open']) });
    expect(toCount([], plan).map((p) => p.condition)).toEqual([undefined]);
    expect(check([], plan, counts([undefined, { CREATED: 2 }])).stuck).toEqual([{ workflow: 'first', state: 'CREATED', count: 2 }]);
  });

  it('will not decide without a count it needs', () => {
    const stored = [wf('orders', ['Open', 'Shipped'])];
    const plan = planAction(stored, { kind: 'import', workflow: wf('orders', ['Open']) });
    expect(() => check(stored, plan, new Map())).toThrow('no count');
  });
});
