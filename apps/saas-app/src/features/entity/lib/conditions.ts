import { keepsNumbers } from '../../../api/exactJson';
import { allOf, NUMBERS_OFF, type FindRequest, type GroupCondition } from '../../../api/instances/findRequest';
import type { ModelRef, QueryCondition } from '../../../api/workflows/workflowDocTypes';
import { kindOf, showValue, type Json } from './json';
import { formatPath, searchPath, type Path } from '../../../api/schema/path';
import type { Row } from './rows';

/** A value ticked to find the entities that have it too. */
export interface Pick {
  path: Path;
  value: Json;
  /** The number of the version it was taken from; 0 when that is not known. */
  fromVersion: number;
  /** Inside a list: in any element, or only at this position. */
  list: 'any' | 'position';
}

/** The conditions of the tray, all of which must hold. */
export type { GroupCondition };

export { NUMBERS_OFF };

/** What ticking a field does, on its box and on the button of the side panel. */
export const FIND_HINT = 'Find entities with the same value in this field. Add more fields to narrow it down.';
/** The same for a ticked field. */
export const FIND_ON_HINT = 'This field is used to find entities. Press again to leave it out.';

/** A set, simple value of the shown version, at a path cyoda-go can search, `null` too; maybe off in this browser. */
export function pickable(row: Row): boolean {
  return row.set && row.shape === 'leaf' && row.change !== 'removed' && searchPath(row.path, 'any') !== undefined;
}

/** Why a row that is `pickable` cannot be ticked here: a browser that rounds numbers would search the wrong one. */
export function pickOff(row: Row): string | undefined {
  return pickable(row) && row.value !== undefined && kindOf(row.value) === 'number' && !keepsNumbers() ? NUMBERS_OFF : undefined;
}

/** A row that can be ticked to find entities. */
export function canPick(row: Row): boolean {
  return pickable(row) && pickOff(row) === undefined;
}

/**
 * One pick per place, list positions included: `$.legs[0].mode` and `$.legs[1].mode` are two picks.
 * Picks that read the same (both in any element, same value) are one condition: see `uniquePicks`.
 */
export function pickKey(path: Path): string {
  return formatPath(path);
}

/** Whether a pick is of a field inside a list. */
export function inList(pick: Pick): boolean {
  return pick.path.some((step) => typeof step === 'number');
}

function jsonPathOf(pick: Pick): string {
  // canPick makes sure there is one.
  return searchPath(pick.path, pick.list) ?? formatPath(pick.path);
}

/**
 * One pick as cyoda-go reads it. A number goes as a JSON number, digit for digit. cyoda-go does not tell
 * `null` from not set in a search, so null asks for either.
 */
function simpleOf(pick: Pick): QueryCondition {
  const jsonPath = jsonPathOf(pick);
  if (pick.value === null) return { type: 'simple', jsonPath, operatorType: 'IS_NULL' };
  return { type: 'simple', jsonPath, operatorType: 'EQUALS', value: pick.value };
}

function stateOf(state: string): QueryCondition {
  return { type: 'lifecycle', field: 'state', operatorType: 'EQUALS', value: state };
}

/** The picks with the same text together, in the order of their first one: one chip and one condition each. */
export function pickGroups(picks: Pick[]): Pick[][] {
  const groups = new Map<string, Pick[]>();
  for (const pick of picks) {
    const text = pickText(pick);
    const group = groups.get(text);
    if (group) group.push(pick);
    else groups.set(text, [pick]);
  }
  return [...groups.values()];
}

/** The first pick of each text: what is counted and searched. */
function uniquePicks(picks: Pick[]): Pick[] {
  return pickGroups(picks).map((group) => group[0]);
}

/** Every pick once, and the state when given, last. */
export function conditionOf(picks: Pick[], state?: string): GroupCondition {
  const conditions = uniquePicks(picks).map(simpleOf);
  if (state !== undefined) conditions.push(stateOf(state));
  return allOf(conditions);
}

/** A pick as the tray shows it: `$.legs[*].mode = "SEA"`. */
export function pickText(pick: Pick): string {
  const path = jsonPathOf(pick);
  return pick.value === null ? `${path} is null or not set` : `${path} = ${showValue(pick.value)}`;
}

export function stateText(state: string): string {
  return `state = ${state}`;
}

/**
 * The lists with two or more conditions in any element, named by their search path without `$.`
 * (`legs`, `packages[*].items`). Such conditions may be met by different elements.
 */
export function looseLists(picks: Pick[]): string[] {
  const counts = new Map<string, number>();
  for (const pick of uniquePicks(picks)) {
    if (pick.list !== 'any') continue;
    pick.path.forEach((step, i) => {
      if (typeof step !== 'number') return;
      const list = searchPath(pick.path.slice(0, i), 'any');
      const name = list === undefined ? '$' : list.slice(2);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    });
  }
  return [...counts].filter(([, n]) => n > 1).map(([name]) => name);
}

/** What Show them hands to the list of entities: a chip per condition, a column per searched field. */
export function findRequestOf(modelRef: ModelRef, picks: Pick[], state?: string): FindRequest {
  const unique = uniquePicks(picks);
  const conditions = unique.map((pick) => ({ text: pickText(pick), condition: simpleOf(pick) }));
  if (state !== undefined) conditions.push({ text: stateText(state), condition: stateOf(state) });
  return { modelRef, conditions, columns: [...new Set(unique.map(jsonPathOf))] };
}
