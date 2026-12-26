/** What the workflow diagram shows on its states: how many entities are there, and where one entity is. */
import type { StateOverlay, StateOverlays } from '@cyoda/workflow-react';

export type StateCounts = Readonly<Record<string, number>>;

/** `1,234,567` */
export function showCount(count: number): string {
  return count.toLocaleString('en-US');
}

/** `640 entities`, `1 entity` */
export function entitiesText(count: number): string {
  return `${showCount(count)} ${count === 1 ? 'entity' : 'entities'}`;
}

/** The number in `state`: cyoda-go leaves out a state without entities, which is 0. */
export function countIn(counts: StateCounts, state: string): number {
  return Object.prototype.hasOwnProperty.call(counts, state) ? counts[state] : 0;
}

/**
 * The overlays of one workflow. With `counts`, every state shows its number. The objects have no
 * prototype, as a state may have any name.
 */
export function overlaysOf(
  workflowName: string,
  states: readonly string[],
  { counts, currentState }: { counts?: StateCounts; currentState?: string },
): StateOverlays {
  const overlays: Record<string, StateOverlay> = Object.create(null);
  for (const state of states) {
    const overlay: StateOverlay = {};
    if (counts) {
      const count = countIn(counts, state);
      overlay.label = showCount(count);
      overlay.labelDescription = entitiesText(count);
    }
    if (state === currentState) {
      overlay.marked = true;
      overlay.markedLabel = 'The entity is in this state now';
    }
    overlays[state] = overlay;
  }
  return Object.assign(Object.create(null), { [workflowName]: overlays });
}
