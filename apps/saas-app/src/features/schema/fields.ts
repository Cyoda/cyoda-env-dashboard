/** A model as rows: what the Fields view lists. */
import type { AskedField } from '../../api/instances';
import { modelPath, parseSimpleView, typesLabel, uniqueKeysOf, type Model, type ModelNode, type Step } from '../../api/schema/model';

export interface Field {
  /** As SIMPLE_VIEW writes it, `[*]` for list elements: `$.legs[*].m`. Unique. */
  path: string;
  name: string;
  /** 0 for the fields of the entity itself. */
  depth: number;
  /** 'INTEGER | ARRAY of OBJECT'. */
  types: string;
  /** Path of the row it is below. */
  parent?: string;
  /** It has rows below it. */
  container: boolean;
  uniqueKeys: Model['uniqueKeys'];
  /** What it can be searched by: its own simple types, then those of its elements. */
  searches: AskedField[];
}

/** The names cyoda-go can search. */
const SEARCHABLE = /^[A-Za-z0-9_-]+$/;

/** The places below a node: its fields, and those of its elements, however deep the lists are. */
function below(node: ModelNode, path: Step[]): { name: string; node: ModelNode; path: Step[] }[] {
  const own = [...(node.fields ?? [])]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, child]) => ({ name, node: child, path: [...path, name] }));
  return node.element ? [...own, ...below(node.element, [...path, null])] : own;
}

function searchesOf(node: ModelNode, path: Step[]): AskedField[] {
  if (!path.every((step) => step === null || SEARCHABLE.test(step))) return [];
  // A field that is only ever null has no value to look for: cyoda-go refuses any.
  const types = node.types.filter((type) => type !== 'NULL');
  const own = types.length > 0 ? [{ path: modelPath(path), types }] : [];
  return node.element ? [...own, ...searchesOf(node.element, [...path, null])] : own;
}

/** The fields of a model from the text of its SIMPLE_VIEW, depth first. Throws when it cannot be read as one. */
export function readFields(text: string): { fields: Field[]; unlocked: boolean } {
  const answer = JSON.parse(text) as { currentState?: unknown };
  const model = parseSimpleView(answer);
  const fields: Field[] = [];
  const add = (from: ModelNode, at: Step[], depth: number, parent?: string) => {
    for (const { name, node, path } of below(from, at)) {
      const keys = new Set(uniqueKeysOf(model, path.map((step) => step ?? 0)));
      const field: Field = {
        path: modelPath(path),
        name,
        depth,
        types: typesLabel(node),
        parent,
        container: false,
        uniqueKeys: model.uniqueKeys.filter((key) => keys.has(key.id)),
        searches: searchesOf(node, path),
      };
      fields.push(field);
      const count = fields.length;
      add(node, path, depth + 1, field.path);
      field.container = fields.length > count;
    }
  };
  add(model.root, [], 0);
  return { fields, unlocked: answer.currentState === 'UNLOCKED' };
}

/** The rows to draw. With a filter: the fields with it in their name or path, and those they are in. */
export function shownFields(fields: Field[], filter: string, isOpen: (path: string) => boolean): Field[] {
  const part = filter.trim().toLowerCase();
  let wanted = fields;
  if (part !== '') {
    const keep = new Set<string>();
    // From the end, so that a field comes before the one it is in.
    for (let i = fields.length - 1; i >= 0; i--) {
      const { path, name, parent } = fields[i];
      if (!keep.has(path) && !path.toLowerCase().includes(part) && !name.toLowerCase().includes(part)) continue;
      keep.add(path);
      if (parent !== undefined) keep.add(parent);
    }
    wanted = fields.filter(({ path }) => keep.has(path));
  }
  const open = new Set<string>();
  return wanted.filter(({ path, parent, container }) => {
    if (parent !== undefined && !open.has(parent)) return false;
    if (container && isOpen(path)) open.add(path);
    return true;
  });
}
