import { describe, it, expect } from 'vitest';
import { validateWorkflowDoc } from '../validateWorkflowDoc';
import type { WorkflowDoc } from '../../../gateways';

const valid: WorkflowDoc = {
  version: '1.0',
  name: 'wf',
  initialState: 'draft',
  states: { draft: { transitions: [{ name: 't1', next: 'draft', manual: false }] } },
  active: true,
};

describe('validateWorkflowDoc', () => {
  it('returns [] for a valid doc', () => {
    expect(validateWorkflowDoc(valid)).toEqual([]);
  });

  it('rule 1: empty version → error at /version', () => {
    expect(validateWorkflowDoc({ ...valid, version: '' })).toContainEqual(
      expect.objectContaining({ path: '/version' }),
    );
  });

  it('rule 2: empty name → error at /name', () => {
    expect(validateWorkflowDoc({ ...valid, name: '' })).toContainEqual(
      expect.objectContaining({ path: '/name' }),
    );
  });

  it('rule 3: empty initialState → error at /initialState', () => {
    expect(validateWorkflowDoc({ ...valid, initialState: '' })).toContainEqual(
      expect.objectContaining({ path: '/initialState' }),
    );
  });

  it('rule 4: empty states object → error at /states', () => {
    expect(validateWorkflowDoc({ ...valid, states: {} })).toContainEqual(
      expect.objectContaining({ path: '/states' }),
    );
  });

  it('rule 5: initialState references non-existent state → error at /initialState', () => {
    expect(validateWorkflowDoc({ ...valid, initialState: 'nope' })).toContainEqual({
      path: '/initialState',
      message: 'Initial state "nope" does not exist.',
    });
  });

  it('rule 6: empty state name (key) → error at /states', () => {
    const bad = { ...valid, states: { '': { transitions: [] }, draft: valid.states.draft } } as any;
    expect(validateWorkflowDoc(bad)).toContainEqual(
      expect.objectContaining({ path: '/states' }),
    );
  });

  it('rule 7a: transition with empty name → error at the transition path', () => {
    const bad: WorkflowDoc = {
      ...valid,
      states: { draft: { transitions: [{ name: '', next: 'draft', manual: false }] } },
    };
    expect(validateWorkflowDoc(bad)).toContainEqual(
      expect.objectContaining({ path: '/states/draft/transitions/0/name' }),
    );
  });

  it('rule 7b: transition with empty next → error at the next path', () => {
    const bad: WorkflowDoc = {
      ...valid,
      states: { draft: { transitions: [{ name: 't', next: '', manual: false }] } },
    };
    expect(validateWorkflowDoc(bad)).toContainEqual(
      expect.objectContaining({ path: '/states/draft/transitions/0/next' }),
    );
  });

  it('rule 7c: transition next references missing state → error at the next path', () => {
    const bad: WorkflowDoc = {
      ...valid,
      states: { draft: { transitions: [{ name: 't', next: 'nope', manual: false }] } },
    };
    expect(validateWorkflowDoc(bad)).toContainEqual({
      path: '/states/draft/transitions/0/next',
      message: 'Target state "nope" does not exist.',
    });
  });

  it('rule 7d: transition manual is undefined → error at the manual path', () => {
    const bad: WorkflowDoc = {
      ...valid,
      states: {
        draft: { transitions: [{ name: 't', next: 'draft', manual: undefined as any }] },
      },
    };
    expect(validateWorkflowDoc(bad)).toContainEqual(
      expect.objectContaining({ path: '/states/draft/transitions/0/manual' }),
    );
  });

  it('rule 8: duplicate transition names within one state → error at second one', () => {
    const bad: WorkflowDoc = {
      ...valid,
      states: {
        draft: {
          transitions: [
            { name: 't', next: 'draft', manual: false },
            { name: 't', next: 'draft', manual: false },
          ],
        },
      },
    };
    expect(validateWorkflowDoc(bad)).toContainEqual(
      expect.objectContaining({ path: '/states/draft/transitions/1/name' }),
    );
  });

  it('rule 9: processor with empty name → error at processor path', () => {
    const bad: WorkflowDoc = {
      ...valid,
      states: {
        draft: {
          transitions: [{
            name: 't', next: 'draft', manual: false,
            processors: [{ type: 'externalized', name: '' }],
          }],
        },
      },
    };
    expect(validateWorkflowDoc(bad)).toContainEqual(
      expect.objectContaining({ path: '/states/draft/transitions/0/processors/0/name' }),
    );
  });

  it('rule 10: processor with invalid executionMode → error', () => {
    const bad: WorkflowDoc = {
      ...valid,
      states: {
        draft: {
          transitions: [{
            name: 't', next: 'draft', manual: false,
            processors: [{ type: 'externalized', name: 'p', executionMode: 'BAD' as any }],
          }],
        },
      },
    };
    expect(validateWorkflowDoc(bad)).toContainEqual(
      expect.objectContaining({ path: '/states/draft/transitions/0/processors/0/executionMode' }),
    );
  });

  it('rule 11a: scheduled processor with delayMs <= 0 → error', () => {
    const bad: WorkflowDoc = {
      ...valid,
      states: {
        draft: {
          transitions: [{
            name: 't', next: 'draft', manual: false,
            processors: [{
              type: 'scheduled', name: 's',
              config: { delayMs: 0, transition: 't' },
            }],
          }],
        },
      },
    };
    expect(validateWorkflowDoc(bad)).toContainEqual(
      expect.objectContaining({ path: '/states/draft/transitions/0/processors/0/config/delayMs' }),
    );
  });

  it('rule 11b: scheduled processor referencing unknown transition → error', () => {
    const bad: WorkflowDoc = {
      ...valid,
      states: {
        draft: {
          transitions: [{
            name: 't', next: 'draft', manual: false,
            processors: [{
              type: 'scheduled', name: 's',
              config: { delayMs: 1000, transition: 'unknown' },
            }],
          }],
        },
      },
    };
    expect(validateWorkflowDoc(bad)).toContainEqual({
      path: '/states/draft/transitions/0/processors/0/config/transition',
      message: 'Scheduled transition "unknown" not found in workflow.',
    });
  });

  it('rule 12: duplicate processor names within one transition → error at second one', () => {
    const bad: WorkflowDoc = {
      ...valid,
      states: {
        draft: {
          transitions: [{
            name: 't', next: 'draft', manual: false,
            processors: [
              { type: 'externalized', name: 'p' },
              { type: 'externalized', name: 'p' },
            ],
          }],
        },
      },
    };
    expect(validateWorkflowDoc(bad)).toContainEqual(
      expect.objectContaining({ path: '/states/draft/transitions/0/processors/1/name' }),
    );
  });
});

describe('validateWorkflowDoc — cyoda-go import rules', () => {
  const goValid: WorkflowDoc = {
    ...valid,
    version: '1.5',
    states: { draft: { transitions: [{ name: 't1', next: 'draft', manual: true }] } },
  };
  const badCriterion = { type: 'simple', jsonPath: 'amount', operation: 'EQUALS', value: '1' };

  it('returns [] for a valid doc', () => {
    expect(validateWorkflowDoc(goValid, { cyodaGo: true })).toEqual([]);
  });

  it('rejects schema version 1.0 in cyoda-go mode only', () => {
    expect(validateWorkflowDoc(valid, { cyodaGo: true })).toContainEqual(
      expect.objectContaining({ path: '/version' }),
    );
    expect(validateWorkflowDoc(valid)).toEqual([]);
  });

  it('validates the workflow criterion', () => {
    expect(validateWorkflowDoc({ ...goValid, criterion: badCriterion }, { cyodaGo: true })).toContainEqual(
      expect.objectContaining({ path: '/criterion/jsonPath' }),
    );
  });

  it('validates transition criteria', () => {
    const doc: WorkflowDoc = {
      ...goValid,
      states: { draft: { transitions: [{ name: 't1', next: 'draft', manual: false, criterion: badCriterion }] } },
    };
    expect(validateWorkflowDoc(doc, { cyodaGo: true })).toContainEqual(
      expect.objectContaining({ path: '/states/draft/transitions/0/criterion/jsonPath' }),
    );
    expect(validateWorkflowDoc(doc)).toEqual([]);
  });

  const withTransition = (t: Record<string, unknown>): WorkflowDoc => ({
    ...goValid,
    states: { draft: { transitions: [{ name: 't', next: 'draft', manual: true, ...t } as any] } },
  });
  const withProcessor = (p: Record<string, unknown>) => withTransition({ processors: [{ type: 'externalized', name: 'p', ...p }] });
  const tPath = '/states/draft/transitions/0';
  const pPath = `${tPath}/processors/0`;
  const issues = (doc: WorkflowDoc) => validateWorkflowDoc(doc, { cyodaGo: true });

  it.each(['1.1', '1.5'])('accepts schema version %s', (version) => {
    expect(issues({ ...goValid, version })).toEqual([]);
  });

  it.each(['1.0', '1.6'])('refuses schema version %s', (version) => {
    expect(issues({ ...goValid, version })).toEqual([expect.objectContaining({ path: '/version' })]);
  });

  it('reports the function conditions cyoda-go 0.9 refuses, with the path of the fault', () => {
    const criterion = {
      type: 'group', operator: 'AND', conditions: [
        { type: 'function' },
        { type: 'function', function: { name: '' } },
        { type: 'function', function: { name: 'f', criterion: { type: 'function', function: { name: 'g' } } } },
        { type: 'function', function: { name: 'f', config: { retryPolicy: 'ALWAYS' } } },
      ],
    };
    expect(issues(withTransition({ criterion }))).toEqual([
      expect.objectContaining({ path: `${tPath}/criterion/conditions/0/function` }),
      expect.objectContaining({ path: `${tPath}/criterion/conditions/1/function/name` }),
      expect.objectContaining({ path: `${tPath}/criterion/conditions/2/function/criterion` }),
      expect.objectContaining({ path: `${tPath}/criterion/conditions/3/function/config/retryPolicy` }),
    ]);
  });

  it('accepts function conditions inside groups', () => {
    const criterion = { type: 'group', operator: 'NOT', conditions: [{ type: 'function', function: { name: 'f' } }] };
    expect(issues(withTransition({ criterion }))).toEqual([]);
    expect(issues({ ...goValid, criterion })).toEqual([]);
  });

  it('refuses a "scheduled" processor, and accepts an "externalized" one or one without a type', () => {
    expect(issues(withProcessor({ type: 'scheduled', config: { delayMs: 1000, transition: 't' } }))).toEqual([
      expect.objectContaining({ path: `${pPath}/type` }),
    ]);
    expect(issues(withProcessor({}))).toEqual([]);
    expect(issues(withProcessor({ type: undefined }))).toEqual([]);
  });

  it.each(['SYNC', 'ASYNC_SAME_TX', 'ASYNC_NEW_TX', 'COMMIT_BEFORE_DISPATCH'])('accepts execution mode %s', (executionMode) => {
    expect(issues(withProcessor({ executionMode }))).toEqual([]);
  });

  it('keeps COMMIT_BEFORE_DISPATCH a cyoda-go mode', () => {
    expect(validateWorkflowDoc(withProcessor({ executionMode: 'COMMIT_BEFORE_DISPATCH' }))).toEqual([
      expect.objectContaining({ path: `${pPath}/executionMode` }),
    ]);
  });

  it('refuses startNewTxOnDispatch outside COMMIT_BEFORE_DISPATCH', () => {
    expect(issues(withProcessor({ executionMode: 'SYNC', startNewTxOnDispatch: true }))).toEqual([
      expect.objectContaining({ path: `${pPath}/startNewTxOnDispatch` }),
    ]);
    expect(issues(withProcessor({ executionMode: 'COMMIT_BEFORE_DISPATCH', startNewTxOnDispatch: true }))).toEqual([]);
    expect(issues(withProcessor({ executionMode: 'SYNC', startNewTxOnDispatch: false }))).toEqual([]);
  });

  it('accepts two processors of one name, as cyoda-go does', () => {
    expect(issues(withTransition({ processors: [{ type: 'externalized', name: 'p' }, { type: 'externalized', name: 'p' }] }))).toEqual([]);
  });

  it.each([-1, 2.5])('refuses a processor waiting %j ms', (responseTimeoutMs) => {
    expect(issues(withProcessor({ config: { responseTimeoutMs } }))).toEqual([
      expect.objectContaining({ path: `${pPath}/config/responseTimeoutMs` }),
    ]);
  });

  it('refuses a manual transition with a schedule', () => {
    expect(issues(withTransition({ manual: true, schedule: { delayMs: 1000 } }))).toEqual([
      expect.objectContaining({ path: `${tPath}/manual` }),
    ]);
    const scheduled: WorkflowDoc = {
      ...goValid,
      states: {
        draft: { transitions: [{ name: 't', next: 'done', manual: false, schedule: { delayMs: 1000 } }] },
        done: {},
      },
    };
    expect(issues(scheduled)).toEqual([]);
  });

  it('refuses an automatic transition back to its own state without a criterion', () => {
    expect(issues(withTransition({ manual: false }))).toEqual([expect.objectContaining({ path: `${tPath}/next` })]);
    const criterion = { type: 'simple', jsonPath: '$.n', operatorType: 'EQUALS', value: 1 };
    expect(issues(withTransition({ manual: false, criterion }))).toEqual([]);
    expect(issues(withTransition({ manual: false, disabled: true }))).toEqual([]);
  });

  it('refuses names longer than 256 bytes', () => {
    const long = 'é'.repeat(129);
    expect(issues({ ...goValid, name: long })).toEqual([expect.objectContaining({ path: '/name' })]);
    expect(issues(withTransition({ name: long }))).toEqual([expect.objectContaining({ path: `${tPath}/name` })]);
    expect(issues(withProcessor({ name: long }))).toEqual([expect.objectContaining({ path: `${pPath}/name` })]);
    expect(issues({ ...goValid, name: 'é'.repeat(128) })).toEqual([]);
  });
});
