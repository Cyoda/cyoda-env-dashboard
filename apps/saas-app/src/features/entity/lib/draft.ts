import { hasOwn, kindOf, type Json } from './json';
import { formatPath, type Path } from '../../../api/schema/path';

type JsonObject = { [field: string]: Json };

/** A copy of the object with one field set. `__proto__` becomes an own field, like parseExact does. */
function withField(object: JsonObject, name: string, value: Json): JsonObject {
  const copy: JsonObject = {};
  for (const key of Object.keys(object)) {
    Object.defineProperty(copy, key, { value: object[key], enumerable: true, writable: true, configurable: true });
  }
  Object.defineProperty(copy, name, { value, enumerable: true, writable: true, configurable: true });
  return copy;
}

function withoutField(object: JsonObject, name: string): JsonObject {
  const copy: JsonObject = {};
  for (const key of Object.keys(object)) {
    if (key === name) continue;
    Object.defineProperty(copy, key, { value: object[key], enumerable: true, writable: true, configurable: true });
  }
  return copy;
}

function fail(path: Path, upTo: number, why: string): never {
  throw new Error(`Cannot change ${formatPath(path.slice(0, upTo + 1))}: ${why}`);
}

/** A copy of `data` with `value` at `path`. Only the places along the path are copied. */
export function setAt(data: Json, path: Path, value: Json): Json {
  return set(data, path, 0, value, path);
}

function set(current: Json | undefined, path: Path, index: number, value: Json, whole: Path): Json {
  if (index === path.length) return value;
  const step = path[index];
  if (typeof step === 'number') {
    if (kindOf(current as Json) !== 'list' || current === undefined) return fail(whole, index, 'there is no list here');
    const list = current as Json[];
    if (!Number.isInteger(step) || step < 0 || step >= list.length) return fail(whole, index, 'no such list position');
    const copy = list.slice();
    copy[step] = set(list[step], path, index + 1, value, whole);
    return copy;
  }
  if (current === undefined) {
    return withField({}, step, set(undefined, path, index + 1, value, whole));
  }
  if (kindOf(current) !== 'object') return fail(whole, index, 'there is no object here');
  const object = current as JsonObject;
  const child = hasOwn(object, step) ? object[step] : undefined;
  return withField(object, step, set(child, path, index + 1, value, whole));
}

/** A copy of `data` without the object field at `path`. A missing field changes nothing. List elements cannot be removed here. */
export function removeAt(data: Json, path: Path): Json {
  if (path.length === 0) throw new Error('Cannot remove the whole entity');
  if (typeof path[path.length - 1] === 'number') {
    throw new Error(`Cannot remove ${formatPath(path)}: list elements are removed in the JSON editor`);
  }
  return remove(data, path, 0);
}

function remove(current: Json, path: Path, index: number): Json {
  const step = path[index];
  const last = index === path.length - 1;
  if (typeof step === 'number') {
    if (kindOf(current) !== 'list') return current;
    const list = current as Json[];
    if (!Number.isInteger(step) || step < 0 || step >= list.length) return current;
    const next = remove(list[step], path, index + 1);
    if (next === list[step]) return current;
    const copy = list.slice();
    copy[step] = next;
    return copy;
  }
  if (kindOf(current) !== 'object' || !hasOwn(current as object, step)) return current;
  const object = current as JsonObject;
  if (last) return withoutField(object, step);
  const next = remove(object[step], path, index + 1);
  return next === object[step] ? current : withField(object, step, next);
}

/** The empty value of a container type. */
export function emptyOf(type: string): Json {
  if (type === 'OBJECT') return {};
  if (type === 'ARRAY') return [];
  throw new Error(`There is no empty value of ${type}`);
}
