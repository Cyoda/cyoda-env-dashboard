import { ExactNumber, parseExact } from '../../../api/exactJson';
import { hasOwn } from './json';
import type { Pick } from './conditions';

/** A value ticked to find entities, and the version it was taken from. */
export interface Ticked {
  pick: Pick;
  tx?: string;
}

/** What the tray holds: the ticked values, and the state when it was asked for. */
export interface Picks {
  ticked: Ticked[];
  state?: string;
}

/**
 * The picks as history state, kept in the entity's own entry so that Back and reload bring them back. The
 * browser keeps state as a structured clone, which would turn an ExactNumber into a plain object: so they go
 * as JSON text, numbers digit for digit.
 */
export function writePicks(picks: Picks): string {
  return JSON.stringify(picks);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStep = (step: unknown) => typeof step === 'string' || (typeof step === 'number' && Number.isSafeInteger(step) && step >= 0);

const isLeaf = (value: unknown) =>
  value === null || ['string', 'number', 'boolean'].includes(typeof value) || value instanceof ExactNumber;

function isTicked(value: unknown): value is Ticked {
  if (!isObject(value) || !isObject(value.pick)) return false;
  if (hasOwn(value, 'tx') && typeof value.tx !== 'string') return false;
  const { path, fromVersion, list } = value.pick;
  return (
    Array.isArray(path) &&
    path.every(isStep) &&
    hasOwn(value.pick, 'value') &&
    isLeaf(value.pick.value) &&
    typeof fromVersion === 'number' &&
    Number.isSafeInteger(fromVersion) &&
    fromVersion >= 0 &&
    (list === 'any' || list === 'position')
  );
}

/** The picks in the history state, numbers as they were ticked; undefined for anything else. */
export function readPicks(state: unknown): Picks | undefined {
  if (!isObject(state) || typeof state.picks !== 'string') return undefined;
  let value: unknown;
  try {
    value = parseExact(state.picks);
  } catch {
    return undefined;
  }
  if (!isObject(value) || !Array.isArray(value.ticked) || !value.ticked.every(isTicked)) return undefined;
  if (hasOwn(value, 'state') && typeof value.state !== 'string') return undefined;
  return value as unknown as Picks;
}
