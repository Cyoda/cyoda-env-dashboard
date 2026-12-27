import { describe, expect, it } from 'vitest';
import type { RunPath } from '../lib/audit';
import { runOverlays } from './runOverlays';

const path = (...states: string[]): RunPath => ({ kind: 'path', states });

describe('runOverlays', () => {
  it('numbers the states in the order they were reached', () => {
    const all = runOverlays(['A', 'B', 'C', 'D'], path('A', 'B', 'C'));
    expect(all.A).toEqual({ label: 'start', labelDescription: 'Where this version started' });
    expect(all.B).toEqual({ label: '1', labelDescription: 'Reached by transition 1 of this version' });
    expect(all.C).toEqual({ label: '2', labelDescription: 'Reached by transition 2 of this version' });
    expect(all.D).toEqual({});
  });
  it('gives a state reached more than once all its numbers, three at most in the label', () => {
    const all = runOverlays(['A', 'B'], path('A', 'B', 'A', 'B', 'A', 'B', 'A', 'B'));
    expect(all.A).toEqual({ label: 'start, 2, 4…', labelDescription: 'Where this version started. Reached by transitions 2, 4 and 6 of this version' });
    expect(all.B).toEqual({ label: '1, 3, 5…', labelDescription: 'Reached by transitions 1, 3, 5 and 7 of this version' });
    expect(runOverlays(['A'], path('A', 'A')).A).toMatchObject({ label: 'start, 1' });
  });
  it('has no labels without a path', () => {
    expect(runOverlays(['A'], { kind: 'none' }).A).toEqual({});
    expect(runOverlays(['A'], { kind: 'uncertain' }).A).toEqual({});
  });
  it.each([
    ['version', 'Where this version left the entity'],
    ['step', 'The state at the chosen step'],
    ['deleted', 'The last state of the deleted entity'],
  ] as const)('marks a state: %s', (why, markedLabel) => {
    const all = runOverlays(['A', 'B'], { kind: 'none' }, { state: 'B', why });
    expect(all).toMatchObject({ A: {}, B: { marked: true, markedLabel } });
    expect(all.A).toEqual({});
  });
  it('leaves out a state the workflow does not have', () => {
    expect(Object.keys(runOverlays(['A'], path('A', 'GONE'), { state: 'OLD', why: 'version' }))).toEqual(['A']);
  });
  it('takes a state named like a property of every object', () => {
    const all = runOverlays(['__proto__', 'constructor'], path('__proto__', 'constructor'));
    expect(all['__proto__']).toMatchObject({ label: 'start' });
    expect(all.constructor).toMatchObject({ label: '1' });
    expect(runOverlays(['constructor'], path('A', 'B')).constructor).toEqual({});
  });
});
