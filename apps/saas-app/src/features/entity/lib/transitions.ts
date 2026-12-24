import type { TransitionDefinition, WorkflowDoc } from '../../../api/workflows/workflowDocTypes';
import { hasOwn } from './json';

/** A transition the person can fire. `to` is undefined when the workflows disagree on it, or none has it. */
export interface Offer {
  name: string;
  to?: string;
}

/**
 * The transitions to offer, from the names cyoda-go gives for the entity
 * (`GET /entity/{id}/transitions`) and the model's workflows. cyoda-go picks
 * a workflow by the data on every call, so the viewer cannot tell which one
 * the names come from. It looks at every active workflow that has the name in
 * this state: a name is left out only if it is automatic in all of them, and
 * the target is named only if they all lead to the same state. A disabled or
 * scheduled transition is not one a save can name, so it does not count.
 */
export function offersOf(names: string[], state: string, workflows: WorkflowDoc[]): Offer[] {
  const active = workflows.filter((w) => w.active !== false);
  const offers: Offer[] = [];
  for (const name of names) {
    const found: TransitionDefinition[] = [];
    for (const workflow of active) {
      const states = workflow.states ?? {};
      const transitions = hasOwn(states, state) ? (states[state].transitions ?? []) : [];
      for (const t of transitions) {
        if (t.name === name && t.disabled !== true && t.schedule === undefined) found.push(t);
      }
    }
    if (found.length > 0 && found.every((t) => t.manual === false)) continue;
    const targets = new Set(found.map((t) => t.next));
    offers.push(targets.size === 1 ? { name, to: found[0].next } : { name });
  }
  return offers;
}
