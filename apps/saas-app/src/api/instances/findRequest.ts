import { parseExact } from '../exactJson';
import type { ModelRef, QueryCondition } from '../workflows/workflowDocTypes';

/**
 * A search the entity page hands to Instances, within the tab (never in the address: it holds values).
 * Each condition has the text its chip shows; the columns are the searched fields, as search paths.
 */
export interface FindRequest {
  modelRef: ModelRef;
  conditions: { text: string; condition: QueryCondition }[];
  columns: string[];
}

/**
 * The request as history state. The browser keeps state as a structured clone, which would turn an
 * ExactNumber into a plain object: so it goes as JSON text, numbers digit for digit.
 */
export function writeFindRequest(request: FindRequest): { find: string } {
  return { find: JSON.stringify(request) };
}

/** Why a browser that rounds numbers searches with none: it would search for another number. */
export const NUMBERS_OFF = 'This browser cannot keep every digit of a number, so numbers cannot be used to find entities.';

/** Conditions that must all hold. */
export interface GroupCondition extends QueryCondition {
  type: 'group';
  operator: 'AND';
  conditions: QueryCondition[];
}

/** The conditions as one search: a group in which all must hold, in their order. */
export function allOf(conditions: QueryCondition[]): GroupCondition {
  return { type: 'group', operator: 'AND', conditions };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The request in history state, numbers as they were written; undefined for anything else. */
export function readFindRequest(state: unknown): FindRequest | undefined {
  if (!isObject(state) || typeof state.find !== 'string') return undefined;
  let value: unknown;
  try {
    value = parseExact(state.find);
  } catch {
    return undefined;
  }
  if (!isObject(value)) return undefined;
  const { modelRef, conditions, columns } = value;
  if (!isObject(modelRef) || typeof modelRef.entityName !== 'string' || typeof modelRef.modelVersion !== 'number') return undefined;
  if (!Array.isArray(conditions) || !conditions.every((c) => isObject(c) && typeof c.text === 'string' && isObject(c.condition))) {
    return undefined;
  }
  if (!Array.isArray(columns) || !columns.every((c) => typeof c === 'string')) return undefined;
  return value as unknown as FindRequest;
}
