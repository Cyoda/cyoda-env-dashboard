import type { TransitionDefinition, WorkflowDoc } from '../../../api/workflows/workflowDocTypes';
import { hasOwn } from './json';

/** A transition the person can fire. `to` is undefined when the workflows disagree on it, or none has it. */
export interface Offer {
  name: string;
  to?: string;
}

/** The transitions that leave a state on their own or by name, in each active workflow: not disabled, not scheduled. */
function leaving(state: string, workflows: WorkflowDoc[]): TransitionDefinition[] {
  return workflows
    .filter((w) => w.active !== false)
    .flatMap(({ states = {} }) => (hasOwn(states, state) ? (states[state].transitions ?? []) : []))
    .filter((t) => t.disabled !== true && t.schedule === undefined);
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
  const here = leaving(state, workflows);
  const offers: Offer[] = [];
  for (const name of names) {
    const found = here.filter((t) => t.name === name);
    if (found.length > 0 && found.every((t) => t.manual === false)) continue;
    const targets = new Set(found.map((t) => t.next));
    offers.push(targets.size === 1 ? { name, to: found[0].next } : { name });
  }
  return offers;
}

/** Whether an automated transition may take the entity out of this state at once, in any active workflow. */
export const goesOn = (state: string, workflows: WorkflowDoc[]): boolean => leaving(state, workflows).some((t) => !t.manual);
