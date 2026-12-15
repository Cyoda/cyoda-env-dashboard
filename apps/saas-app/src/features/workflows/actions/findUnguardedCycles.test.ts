import { describe, it, expect } from 'vitest';
import { findUnguardedCycles } from './findUnguardedCycles';
import type { WorkflowDoc } from '../../../api/workflows';

type Edge = [from: string, to: string, extra?: Record<string, unknown>];

/** A workflow whose transitions are automatic unless `extra` says otherwise. */
function doc(states: string[], edges: Edge[]): WorkflowDoc {
  const all: WorkflowDoc['states'] = Object.fromEntries(states.map((s) => [s, { transitions: [] }]));
  edges.forEach(([from, to, extra], i) => all[from].transitions!.push({ name: `t${i}`, next: to, manual: false, ...extra } as never));
  return { version: '1.5', name: 'w', initialState: states[0], active: true, states: all };
}

describe('findUnguardedCycles', () => {
  it('finds none in a workflow without one', () => {
    expect(findUnguardedCycles(doc(['a', 'b'], [['a', 'b']]))).toEqual([]);
  });

  it('names a transition back to its own state', () => {
    expect(findUnguardedCycles(doc(['a'], [['a', 'a']]))).toEqual([['a', 'a']]);
  });

  it('names a cycle through several states, from where it is entered first', () => {
    expect(findUnguardedCycles(doc(['a', 'b', 'c'], [['a', 'b'], ['b', 'c'], ['c', 'b']]))).toEqual([['b', 'c', 'b']]);
  });

  it('counts scheduled transitions, as cyoda-go does', () => {
    const d = doc(['a', 'b'], [['a', 'b', { schedule: { delayMs: 1000 } }], ['b', 'a']]);
    expect(findUnguardedCycles(d)).toEqual([['a', 'b', 'a']]);
  });

  it.each([
    ['manual', { manual: true }],
    ['disabled', { disabled: true }],
    ['guarded by a criterion', { criterion: { type: 'simple', jsonPath: '$.n', operatorType: 'EQUALS', value: 1 } }],
  ])('leaves out a transition that is %s', (_case, extra) => {
    expect(findUnguardedCycles(doc(['a', 'b'], [['a', 'b'], ['b', 'a', extra]]))).toEqual([]);
  });

  it('counts a criterion of null as none', () => {
    expect(findUnguardedCycles(doc(['a'], [['a', 'a', { criterion: null }]]))).toEqual([['a', 'a']]);
  });

  it('names each separate cycle once, with every state of a group whose cycles share states', () => {
    const d = doc(['a', 'b', 'c', 'd'], [['a', 'a'], ['b', 'c'], ['c', 'd'], ['d', 'b'], ['c', 'b']]);
    expect(findUnguardedCycles(d)).toEqual([['a', 'a'], ['b', 'c', 'd', 'b']]);
  });

  it('names every state of two cycles through one state, by the transitions there are', () => {
    const d = doc(['hub', 'x', 'y'], [['hub', 'x'], ['x', 'hub'], ['hub', 'y'], ['y', 'hub']]);
    expect(findUnguardedCycles(d)).toEqual([['hub', 'x', 'hub', 'y', 'hub']]);
  });

  it('closes a group by its shortest way back to the start when no transition leads there straight', () => {
    const d = doc(['a', 'b', 'c'], [['a', 'b'], ['b', 'c'], ['c', 'b'], ['b', 'a']]);
    expect(findUnguardedCycles(d)).toEqual([['a', 'b', 'c', 'b', 'a']]);
  });

  it('ignores transitions to states that do not exist', () => {
    expect(findUnguardedCycles(doc(['a'], [['a', 'zz']]))).toEqual([]);
  });
});
