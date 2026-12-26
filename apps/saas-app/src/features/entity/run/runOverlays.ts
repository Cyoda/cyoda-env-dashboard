import type { StateOverlay } from '@cyoda/workflow-react';
import type { RunPath } from '../lib/audit';

export type Mark = { state: string; why: 'version' | 'step' | 'deleted' };

const MARKED: Record<Mark['why'], string> = {
  version: 'Where this version left the entity',
  step: 'The state at the chosen step',
  deleted: 'The last state of the deleted entity',
};
/** As many as a state has room for. */
const LABELS = 3;

/** `2`, `2 and 4`, `2, 4 and 6` */
const listed = (numbers: number[]) =>
  numbers.length < 2 ? numbers.join() : `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`;

/** The label of a state at these places of the path; 0 is where it started. */
function labelOf(places: number[]): StateOverlay {
  const names = places.map((place) => (place === 0 ? 'start' : String(place)));
  const reached = places.filter((place) => place > 0);
  const said = [
    places[0] === 0 && 'Where this version started',
    reached.length > 0 && `Reached by ${reached.length === 1 ? 'transition' : 'transitions'} ${listed(reached)} of this version`,
  ];
  return {
    label: names.slice(0, LABELS).join(', ') + (names.length > LABELS ? '…' : ''),
    labelDescription: said.filter(Boolean).join('. '),
  };
}

/**
 * What the states of the workflow show: the path numbered in order, and the mark. States the workflow does not
 * have are left out. The object has no prototype, as a state may have any name.
 */
export function runOverlays(states: readonly string[], path: RunPath, mark?: Mark): Record<string, StateOverlay> {
  const places = new Map<string, number[]>();
  if (path.kind === 'path') {
    path.states.forEach((state, i) => {
      const known = places.get(state);
      if (known) known.push(i);
      else places.set(state, [i]);
    });
  }
  const overlays: Record<string, StateOverlay> = Object.create(null);
  for (const state of states) {
    const at = places.get(state);
    const overlay: StateOverlay = at ? labelOf(at) : {};
    if (mark?.state === state) {
      overlay.marked = true;
      overlay.markedLabel = MARKED[mark.why];
    }
    overlays[state] = overlay;
  }
  return overlays;
}
