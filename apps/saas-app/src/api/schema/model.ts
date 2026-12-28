import { formatPath, type Path } from './path';

export interface ModelNode {
  /** Simple types, e.g. ['INTEGER', 'STRING']; ['NULL'] means only ever null. */
  types: string[];
  /** Present: the place may be an object. */
  fields?: Map<string, ModelNode>;
  /** Present: the place may be a list. */
  element?: ModelNode;
}

export interface Model {
  root: ModelNode;
  uniqueKeys: { id: string; fields: string[] }[];
}

/** One step of a path as SIMPLE_VIEW writes it; null is `[*]`, a list element. */
export type Step = string | null;

const STEP = /^(?:\.([A-Za-z0-9_-]+)|\[("(?:[^"\\]|\\.)*")\]|\[(\*|\d+)\])/;

function steps(text: string, from: number, what: string): Step[] {
  const result: Step[] = [];
  let rest = text.slice(from);
  while (rest.length > 0) {
    const m = STEP.exec(rest);
    if (!m) throw new Error(`Cannot read ${what}: ${JSON.stringify(text)}`);
    if (m[1] !== undefined) result.push(m[1]);
    else if (m[2] !== undefined) result.push(JSON.parse(m[2]) as string);
    else result.push(null);
    rest = rest.slice(m[0].length);
  }
  return result;
}

const newNode = (): ModelNode => ({ types: [] });

function child(node: ModelNode, name: string): ModelNode {
  node.fields ??= new Map();
  let next = node.fields.get(name);
  if (!next) {
    next = newNode();
    node.fields.set(name, next);
  }
  return next;
}

function elementOf(node: ModelNode): ModelNode {
  node.element ??= newNode();
  return node.element;
}

function walk(node: ModelNode, path: Step[]): ModelNode {
  let current = node;
  for (const step of path) current = step === null ? elementOf(current) : child(current, step);
  return current;
}

function hasObject(node: ModelNode): boolean {
  return node.fields !== undefined || (node.element !== undefined && hasObject(node.element));
}

function readTypes(value: unknown, where: string): string[] {
  if (typeof value === 'string') {
    const text = value.trim();
    if (text.startsWith('[') && text.endsWith(']')) {
      return text.slice(1, -1).split(',').map((t) => t.trim()).filter((t) => t !== '');
    }
    return [value];
  }
  if (Array.isArray(value) && value.every((t) => typeof t === 'string')) return value as string[];
  throw new Error(`Cannot read the type of ${where}: ${JSON.stringify(value)}`);
}

/** Reads the answer of cyoda-go for a model exported as SIMPLE_VIEW. Throws on a form it does not know. */
export function parseSimpleView(answer: unknown): Model {
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    throw new Error('Cannot read the model: the answer is not an object');
  }
  const body = answer as { model?: unknown; uniqueKeys?: unknown };
  const sections = body.model;
  if (typeof sections !== 'object' || sections === null || Array.isArray(sections)) {
    throw new Error('Cannot read the model: "model" is not an object');
  }
  const root: ModelNode = { types: [], fields: new Map() };

  // First the structure of all sections, then the types, so the order of the sections does not matter.
  const entries = Object.entries(sections as Record<string, unknown>);
  const located: { section: ModelNode; path: string; content: Record<string, unknown> }[] = [];
  for (const [path, content] of entries) {
    if (!path.startsWith('$')) throw new Error(`Cannot read the section ${JSON.stringify(path)}: it does not start with $`);
    if (typeof content !== 'object' || content === null || Array.isArray(content)) {
      throw new Error(`Cannot read the section ${path}: it is not an object`);
    }
    const node = walk(root, steps(path, 1, `the section path`));
    node.fields ??= new Map();
    located.push({ section: node, path, content: content as Record<string, unknown> });
  }
  const markers: ModelNode[] = [];
  for (const { section, path, content } of located) {
    for (const [key, value] of Object.entries(content)) {
      const where = `${key} in ${path}`;
      if (key === '#' || key.startsWith('#.')) {
        if (typeof value !== 'string') throw new Error(`Cannot read the type of ${where}: ${JSON.stringify(value)}`);
        if (key !== '#') {
          const parts = steps(key, 1, `the key ${where}`);
          if (parts.length !== 1 || parts[0] === null) throw new Error(`Cannot read the key ${where}`);
          markers.push(child(section, parts[0]));
        }
      } else if (key.startsWith('.')) {
        const types = readTypes(value, where);
        const node = walk(section, steps(key, 0, `the key ${where}`));
        for (const t of types) if (!node.types.includes(t)) node.types.push(t);
      } else {
        throw new Error(`Cannot read the key ${JSON.stringify(key)} in ${path}: it starts with neither . nor #`);
      }
    }
  }

  // An object marker without a section below it: an object with no known fields.
  for (const node of markers) if (!hasObject(node)) node.fields = new Map();

  const uniqueKeys: Model['uniqueKeys'] = [];
  if (body.uniqueKeys !== undefined) {
    if (!Array.isArray(body.uniqueKeys)) throw new Error('Cannot read uniqueKeys: not a list');
    for (const key of body.uniqueKeys as unknown[]) {
      const k = key as { id?: unknown; fields?: unknown } | null;
      if (
        typeof k !== 'object' || k === null || typeof k.id !== 'string' ||
        !Array.isArray(k.fields) || !k.fields.every((f) => typeof f === 'string')
      ) {
        throw new Error(`Cannot read a unique key: ${JSON.stringify(key)}`);
      }
      uniqueKeys.push({ id: k.id, fields: k.fields as string[] });
    }
  }
  return { root, uniqueKeys };
}

/** The node a path leads to, or undefined when the model has no such place. */
export function nodeAt(model: Model, path: Path): ModelNode | undefined {
  let node: ModelNode | undefined = model.root;
  for (const step of path) {
    if (!node) return undefined;
    if (typeof step === 'number') node = node.element;
    else node = node.fields?.get(step);
  }
  return node;
}

/** 'INTEGER | STRING', 'ARRAY of OBJECT'. */
export function typesLabel(node: ModelNode): string {
  const parts = [...node.types];
  if (node.fields) parts.push('OBJECT');
  if (node.element) parts.push(`ARRAY of ${typesLabel(node.element)}`);
  return parts.join(' | ');
}

/** What a value may become here: simple types, then OBJECT, then ARRAY. */
export function choices(node: ModelNode): string[] {
  const result = [...node.types];
  if (node.fields) result.push('OBJECT');
  if (node.element) result.push('ARRAY');
  return result;
}

/** The ids of the unique keys the field at `path` is part of. List positions may be `[*]` in the key. */
export function uniqueKeysOf(model: Model, path: Path): string[] {
  const wanted = formatPath(path);
  const same = (field: string): boolean => {
    if (field === wanted) return true;
    if (!field.startsWith('$')) return false;
    let parts: Step[];
    try {
      parts = steps(field, 1, 'a unique key field');
    } catch {
      return false;
    }
    return (
      parts.length === path.length &&
      parts.every((p, i) => (p === null ? typeof path[i] === 'number' : p === path[i]))
    );
  };
  return model.uniqueKeys.filter((k) => k.fields.some(same)).map((k) => k.id);
}

/** A model path as SIMPLE_VIEW writes it: `[*]` for any list element. */
export function modelPath(steps: Step[]): string {
  let text = '$';
  for (const step of steps) {
    if (step === null) text += '[*]';
    else if (/^[A-Za-z0-9_-]+$/.test(step)) text += `.${step}`;
    else text += `[${JSON.stringify(step)}]`;
  }
  return text;
}

const byName = (node: ModelNode) => [...(node.fields ?? new Map<string, ModelNode>())].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** A place that is new: its types where it holds values, then what is inside it. */
function newPlace(node: ModelNode, path: Step[], out: string[]): void {
  const types = [...node.types];
  if (node.fields && node.fields.size === 0) types.push('OBJECT');
  const element = node.element;
  // A list of values is one place; a list of objects is named by its fields.
  if (element && !element.fields) types.push(`ARRAY of ${typesLabel(element)}`);
  if (types.length > 0) out.push(`${modelPath(path)}, ${types.join(' | ')}, is new`);
  for (const [name, child] of byName(node)) newPlace(child, [...path, name], out);
  if (element?.fields) newPlace(element, [...path, null], out);
}

function comparePlace(before: ModelNode, after: ModelNode, path: Step[], out: string[]): void {
  const more = after.types.filter((t) => !before.types.includes(t));
  if (after.fields && !before.fields) more.push('OBJECT');
  if (after.element && !before.element) more.push(after.element.fields ? 'ARRAY' : `ARRAY of ${typesLabel(after.element)}`);
  if (more.length > 0) out.push(`${modelPath(path)} now also takes ${more.join(' and ')}`);
  for (const [name, child] of byName(after)) {
    const was = before.fields?.get(name);
    if (was) comparePlace(was, child, [...path, name], out);
    else newPlace(child, [...path, name], out);
  }
  if (after.element) {
    if (before.element) comparePlace(before.element, after.element, [...path, null], out);
    else if (after.element.fields) newPlace(after.element, [...path, null], out);
  }
}

/**
 * What a model gained, as short phrases: "$.zz, INTEGER, is new" and
 * "$.a now also takes STRING". A save can only add to a model, so nothing
 * is said about what it lost. Empty when nothing changed.
 */
export function modelChanges(before: Model, after: Model): string[] {
  const out: string[] = [];
  comparePlace(before.root, after.root, [], out);
  return out;
}
