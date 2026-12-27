import { ExactNumber, type Json } from '../../../api/exactJson';
import type { Path } from '../../../api/schema/path';

export type { Json };
export type Kind = 'null' | 'boolean' | 'string' | 'number' | 'list' | 'object';

export function kindOf(value: Json): Kind {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'list';
  if (value instanceof ExactNumber) return 'number';
  switch (typeof value) {
    case 'boolean':
      return 'boolean';
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    default:
      return 'object';
  }
}

/** The JSON text of a number, digit for digit. */
function numberText(value: number | ExactNumber): string {
  return value instanceof ExactNumber ? value.text : JSON.stringify(value);
}

/** Own fields only (`Object.hasOwn` is not in this project's lib). */
export function hasOwn(object: object, field: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, field);
}

function asObject(value: Json): { [field: string]: Json } {
  return value as { [field: string]: Json };
}

/** Numbers are equal when their text is; objects when their own fields are, in any order; lists by position. */
export function sameValue(a: Json, b: Json): boolean {
  const kind = kindOf(a);
  if (kind !== kindOf(b)) return false;
  switch (kind) {
    case 'number':
      return numberText(a as number | ExactNumber) === numberText(b as number | ExactNumber);
    case 'list': {
      const x = a as Json[];
      const y = b as Json[];
      return x.length === y.length && x.every((item, i) => sameValue(item, y[i]));
    }
    case 'object': {
      const x = asObject(a);
      const y = asObject(b);
      const keys = Object.keys(x);
      return keys.length === Object.keys(y).length && keys.every((k) => hasOwn(y, k) && sameValue(x[k], y[k]));
    }
    default:
      return a === b;
  }
}

/** One value as JSON text, on one line, objects with fields in their own order. */
export function showValue(value: Json): string {
  return write(value, '', false);
}

/** JSON with two spaces of indent and fields sorted by name. */
export function formatJson(value: Json): string {
  return write(value, '', true);
}

function write(value: Json, indent: string, sort: boolean): string {
  switch (kindOf(value)) {
    case 'number':
      return numberText(value as number | ExactNumber);
    case 'list': {
      const items = value as Json[];
      if (items.length === 0) return '[]';
      if (!sort) return `[${items.map((i) => write(i, '', false)).join(',')}]`;
      const inner = `${indent}  `;
      return `[\n${items.map((i) => inner + write(i, inner, true)).join(',\n')}\n${indent}]`;
    }
    case 'object': {
      const object = asObject(value);
      const keys = Object.keys(object);
      if (keys.length === 0) return '{}';
      if (!sort) return `{${keys.map((k) => `${JSON.stringify(k)}:${write(object[k], '', false)}`).join(',')}}`;
      const inner = `${indent}  `;
      const lines = keys.sort().map((k) => `${inner}${JSON.stringify(k)}: ${write(object[k], inner, true)}`);
      return `{\n${lines.join(',\n')}\n${indent}}`;
    }
    default:
      return JSON.stringify(value);
  }
}

/** The value at a path, or undefined. Only own fields are read. */
export function getAt(value: Json, path: Path): Json | undefined {
  let current: Json = value;
  for (const step of path) {
    const kind = kindOf(current);
    if (typeof step === 'number') {
      if (kind !== 'list' || !Number.isInteger(step) || step < 0 || step >= (current as Json[]).length) return undefined;
      current = (current as Json[])[step];
    } else {
      if (kind !== 'object' || !hasOwn(current as object, step)) return undefined;
      current = (current as { [field: string]: Json })[step];
    }
  }
  return current;
}
