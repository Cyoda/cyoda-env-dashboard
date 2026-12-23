import { describe, expect, it } from 'vitest';
import type { WorkflowDoc } from '../../../api/workflows/workflowDocTypes';
import { offersOf } from './transitions';

const workflow = (name: string, states: WorkflowDoc['states'], active?: boolean): WorkflowDoc => ({
  version: '1.0', name, initialState: 'NEW', states, ...(active === undefined ? {} : { active }),
});

const a = workflow('a', {
  NEW: {
    transitions: [
      { name: 'Book', next: 'BOOKED', manual: true },
      { name: 'Auto', next: 'DONE', manual: false },
      { name: 'Odd', next: 'X', manual: true },
    ],
  },
});
const b = workflow('b', {
  NEW: {
    transitions: [
      { name: 'Book', next: 'BOOKED', manual: true },
      { name: 'Odd', next: 'Y', manual: true },
    ],
  },
});

describe('offersOf', () => {
  it('leaves out what is automatic everywhere and names a target only when the workflows agree', () => {
    expect(offersOf(['Book', 'Auto', 'Odd'], 'NEW', [a, b])).toEqual([{ name: 'Book', to: 'BOOKED' }, { name: 'Odd' }]);
  });

  it('keeps a name that is manual in one active workflow and automatic in another', () => {
    const c = workflow('c', { NEW: { transitions: [{ name: 'Auto', next: 'DONE', manual: true }] } });
    expect(offersOf(['Auto'], 'NEW', [a, c])).toEqual([{ name: 'Auto', to: 'DONE' }]);
  });

  it('counts only active workflows', () => {
    const off = workflow('off', { NEW: { transitions: [{ name: 'Book', next: 'ELSEWHERE', manual: true }] } }, false);
    expect(offersOf(['Book'], 'NEW', [a, off])).toEqual([{ name: 'Book', to: 'BOOKED' }]);
    // Active unless it says otherwise.
    const on = workflow('on', { NEW: { transitions: [{ name: 'Book', next: 'ELSEWHERE', manual: true }] } }, true);
    expect(offersOf(['Book'], 'NEW', [a, on])).toEqual([{ name: 'Book' }]);
  });

  it('looks only at the given state', () => {
    const later = workflow('later', { BOOKED: { transitions: [{ name: 'Book', next: 'Z', manual: false }] } });
    expect(offersOf(['Book'], 'NEW', [a, later])).toEqual([{ name: 'Book', to: 'BOOKED' }]);
  });

  it('keeps a name no active workflow has here, without a target, and keeps the order of the names', () => {
    expect(offersOf(['Odd', 'Unknown', 'Book'], 'NEW', [a])).toEqual([
      { name: 'Odd', to: 'X' },
      { name: 'Unknown' },
      { name: 'Book', to: 'BOOKED' },
    ]);
    expect(offersOf(['Book'], 'NEW', [])).toEqual([{ name: 'Book' }]);
  });

  it('does not count a disabled or scheduled transition of that name', () => {
    const d = workflow('d', {
      NEW: {
        transitions: [
          { name: 'Book', next: 'ELSEWHERE', manual: true, disabled: true },
          { name: 'Odd', next: 'Y', manual: false, schedule: { delayMs: 10 } },
        ],
      },
    });
    expect(offersOf(['Book', 'Odd'], 'NEW', [a, d])).toEqual([{ name: 'Book', to: 'BOOKED' }, { name: 'Odd', to: 'X' }]);
  });
});
