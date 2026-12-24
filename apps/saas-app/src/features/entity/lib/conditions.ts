import type { FindRequest } from '../../../api/instances';
import type { ModelRef, QueryCondition } from '../../../api/workflows/workflowDocTypes';
import { showValue, type Json } from './json';
import { formatPath, searchPath, type Path } from './path';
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
export interface GroupCondition extends QueryCondition {
  type: 'group';
  operator: 'AND';
  conditions: QueryCondition[];
}

/** A set, simple value of the shown version, at a path cyoda-go can search. `null` too. */
export function canPick(row: Row): boolean {
  return row.set && row.shape === 'leaf' && row.change !== 'removed' && searchPath(row.path, 'any') !== undefined;
}

/** The same path, whatever list positions it has: one pick per field. */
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

/** Every pick, and the state when given, last. */
export function conditionOf(picks: Pick[], state?: string): GroupCondition {
  const conditions = picks.map(simpleOf);
  if (state !== undefined) conditions.push(stateOf(state));
  return { type: 'group', operator: 'AND', conditions };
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
  for (const pick of picks) {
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

/** What Show them hands to Instances: a chip per condition, a column per picked field. */
export function findRequestOf(modelRef: ModelRef, picks: Pick[], state?: string): FindRequest {
  const conditions = picks.map((pick) => ({ text: pickText(pick), condition: simpleOf(pick) }));
  if (state !== undefined) conditions.push({ text: stateText(state), condition: stateOf(state) });
  return { modelRef, conditions, columns: picks.map(jsonPathOf) };
}
