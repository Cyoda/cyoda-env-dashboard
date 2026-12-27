/** A field to search by: its path as a search writes it, `[*]` for any list element, and its simple types. */
export interface AskedField {
  path: string;
  types: string[];
}

/** The field as history state for the list of entities, which opens Advanced search for it. */
export function writeAskedField(field: AskedField): { ask: AskedField } {
  return { ask: field };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** The field in history state; undefined for anything else. */
export function readAskedField(state: unknown): AskedField | undefined {
  if (!isObject(state) || !isObject(state.ask)) return undefined;
  const { path, types } = state.ask;
  if (typeof path !== 'string' || !Array.isArray(types) || !types.every((type) => typeof type === 'string')) return undefined;
  return { path, types };
}

/** The types whose values JSON writes without quotes. */
const BARE = new Set([
  'INTEGER', 'LONG', 'BIG_INTEGER', 'UNBOUND_INTEGER', 'DOUBLE', 'BIG_DECIMAL', 'UNBOUND_DECIMAL', 'BOOLEAN',
]);

/**
 * The text of a search for a field, without the value, and where the value goes. For a number it is not JSON
 * until the value is there; for anything else the value goes between quotes.
 */
export function draftOf({ path, types }: AskedField): { text: string; at: number } {
  const search = {
    type: 'group',
    operator: 'AND',
    conditions: [{ type: 'simple', jsonPath: path, operatorType: 'EQUALS', value: '' }],
  };
  const text = JSON.stringify(search, null, 2);
  const at = text.lastIndexOf('""');
  if (!types.every((type) => BARE.has(type))) return { text, at: at + 1 };
  return { text: text.slice(0, at) + text.slice(at + 2), at };
}
