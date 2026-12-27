import type { ChangeKind, DiffNode } from './compare';
import { formatJson, getAt, hasOwn, kindOf, showValue, type Json } from './json';
import { nodeAt, type Model, type ModelNode } from '../../../api/schema/model';
import { formatPath, type Path } from '../../../api/schema/path';

export interface RowsInput {
  data: Json;
  model?: Model;
  /** The rows start below this place: the part opened alone, or `[]` for the whole entity. */
  root: Path;
  /** formatPath of each open row. */
  open: ReadonlySet<string>;
  showUnset: boolean;
  /** `compare(other version, data)`. */
  diff?: DiffNode;
  /** Rows to keep, with their parents. */
  only?: ReadonlySet<string>;
  /** Every row is open and `open` is ignored. */
  openAll?: boolean;
}

export interface Row {
  /** formatPath; a removed element is `$.legs[-2]` (index 1 in the other version), an unset list's element `$.legs[*]`. */
  id: string;
  /** formatPath(path) is the id, except below an unset list's element, whose step is '*'. */
  path: Path;
  depth: number;
  /** The field name or the position; for a removed element its position in the other version. */
  name: string | number;
  /** The id of the parent row; none at the top. */
  parent?: string;
  shape: 'leaf' | 'object' | 'list';
  /** An object or list that opens to nothing: no twisty, never open. */
  empty: boolean;
  /** False for a place only the model has. */
  set: boolean;
  /** The value here; for a removed row the value in the other version. */
  value?: Json;
  node?: ModelNode;
  open: boolean;
  change?: ChangeKind;
  /** For a changed row: the value in the other version. */
  other?: Json;
  /** The number of changes below this row. */
  inside: number;
  /** 1-based, among the rows with the same parent. */
  position: number;
  siblings: number;
}

/** Where the walk is in the comparison: a node of it, or a change all rows below share. */
interface Compared {
  diff?: DiffNode;
  all?: ChangeKind;
}

type Fields = { [field: string]: Json };

/** The rows on show, in order: fields by name, elements in their order. */
export function visibleRows(input: RowsInput): Row[] {
  const { data, model, root, showUnset, only } = input;
  const open = (id: string): boolean => input.openAll === true || input.open.has(id);
  const out: Row[] = [];
  const value = getAt(data, root);
  if (value === undefined) return out;
  const node = model ? nodeAt(model, root) : undefined;

  const walk = (place: Place, depth: number, parent: string | undefined): void => {
    for (const child of children(place, showUnset)) {
      const row = makeRow(child, depth, parent, open, showUnset);
      out.push(row);
      if (row.open) walk(child, depth + 1, row.id);
    }
  };
  walk({ id: formatPath(root), path: root, value, node, compared: comparedAt(input.diff, root) }, 0, undefined);

  return numbered(only ? keep(out, only) : out);
}

/** One place in the tree, before it becomes a row. */
interface Place {
  id: string;
  path: Path;
  name?: string | number;
  value?: Json;
  node?: ModelNode;
  compared: Compared;
}

function makeRow(
  place: Place,
  depth: number,
  parent: string | undefined,
  isOpen: (id: string) => boolean,
  showUnset: boolean,
): Row {
  const { id, path, value, node, compared } = place;
  const set = value !== undefined;
  const shape = set ? shapeOf(value) : node?.fields ? 'object' : node?.element ? 'list' : 'leaf';
  const change = compared.all ?? (compared.diff && compared.diff.state !== 'same' ? compared.diff.state : undefined);
  // Only an empty or unset one can open to nothing; its children are few to find.
  const empty = shape !== 'leaf' && sizeOf(value) === 0 && children(place, showUnset).length === 0;
  const row: Row = {
    id,
    path,
    depth,
    name: place.name!,
    parent,
    shape,
    empty,
    set,
    value,
    node,
    open: shape !== 'leaf' && !empty && isOpen(id),
    change,
    inside: compared.all ? 0 : (compared.diff?.inside ?? 0),
    position: 0,
    siblings: 0,
  };
  if (change === 'changed' && !compared.all) row.other = compared.diff!.before;
  return row;
}

/** The number of fields or elements; 0 for a place without a value. */
function sizeOf(value: Json | undefined): number {
  if (value === undefined || value === null || typeof value !== 'object') return 0;
  return Array.isArray(value) ? value.length : Object.keys(value).length;
}

function shapeOf(value: Json): Row['shape'] {
  const kind = kindOf(value);
  return kind === 'list' ? 'list' : kind === 'object' ? 'object' : 'leaf';
}

/** What the children of a place inherit from its comparison. */
function below(compared: Compared): Compared {
  if (compared.all) return { all: compared.all };
  const diff = compared.diff;
  if (!diff) return {};
  // Inside a value of another kind, nothing was there in the other version.
  if (diff.state === 'changed') return { all: 'added' };
  if (diff.state !== 'same') return { all: diff.state };
  return { diff };
}

function children(place: Place, showUnset: boolean): Place[] {
  const { value, node } = place;
  const compared = below(place.compared);
  const kind = value === undefined ? undefined : kindOf(value);
  if (kind === 'object' || (value === undefined && node?.fields)) return fieldsOf(place, compared, showUnset);
  if (kind === 'list' || (value === undefined && node?.element)) return elementsOf(place, compared, showUnset);
  return [];
}

function fieldsOf(place: Place, compared: Compared, showUnset: boolean): Place[] {
  const value = place.value as Fields | undefined;
  const diffFields = compared.diff?.fields;
  const names = new Set<string>(value ? Object.keys(value) : []);
  if (diffFields) for (const [name, d] of diffFields) if (d.state === 'removed') names.add(name);
  if (showUnset && place.node?.fields) for (const name of place.node.fields.keys()) names.add(name);

  return [...names].sort().map((name) => {
    const path = [...place.path, name];
    const node = place.node?.fields?.get(name);
    const id = place.id + formatPath([name]).slice(1);
    if (value && hasOwn(value, name)) {
      return { id, path, name, value: value[name], node, compared: childCompared(compared, diffFields?.get(name)) };
    }
    const removed = diffFields?.get(name);
    if (removed?.state === 'removed') return { id, path, name, value: removed.before, node, compared: { diff: removed } };
    return { id, path, name, node, compared: {} };
  });
}

function elementsOf(place: Place, compared: Compared, showUnset: boolean): Place[] {
  const list = place.value as Json[] | undefined;
  const element = place.node?.element;
  const out: Place[] = [];
  const at = (index: number, value: Json, own: Compared): Place => {
    const path = [...place.path, index];
    return { id: `${place.id}[${index}]`, path, name: index, value, node: element, compared: own };
  };
  const diffElements = compared.diff?.elements;
  if (list && diffElements) {
    for (const e of diffElements) {
      if (e.after !== undefined) out.push(at(e.after, list[e.after], { diff: e.node }));
      else if (e.before !== undefined) out.push({ ...at(-(e.before + 1), e.node.before!, { diff: e.node }), name: e.before });
    }
  } else if (list) {
    list.forEach((value, index) => out.push(at(index, value, compared.all ? { all: compared.all } : {})));
  }
  if (out.length === 0 && showUnset && element) {
    out.push({ id: `${place.id}[*]`, path: [...place.path, '*'], name: '*', node: element, compared: {} });
  }
  return out;
}

function childCompared(compared: Compared, diff: DiffNode | undefined): Compared {
  if (compared.all) return { all: compared.all };
  return diff ? { diff } : {};
}

/** The comparison at the root, following fields and elements by their place in the shown data. */
function comparedAt(diff: DiffNode | undefined, root: Path): Compared {
  let compared: Compared = diff ? { diff } : {};
  for (const step of root) {
    const inner = below(compared);
    if (inner.all || !inner.diff) {
      compared = inner;
      continue;
    }
    const next =
      typeof step === 'number'
        ? inner.diff.elements?.find((e) => e.after === step)?.node
        : inner.diff.fields?.get(step);
    compared = next ? { diff: next } : {};
  }
  return compared;
}

/**
 * The rows a comparison marks, in row order. `top` has one row per change, as
 * `changesOf` counts them; `all` adds the rows inside an added, removed or
 * changed one. `open`, `only` and `showUnset` have no influence.
 */
export function changedRows(input: RowsInput & { diff: DiffNode }): { top: string[]; all: string[] } {
  const rows = visibleRows({ ...input, open: new Set(), openAll: true, only: undefined, showUnset: false });
  const marked = new Set<string>();
  const top: string[] = [];
  for (const row of rows) {
    if (!row.change) continue;
    marked.add(row.id);
    if (row.parent === undefined || !marked.has(row.parent)) top.push(row.id);
  }
  return { top, all: [...marked] };
}

/** The ids of the rows above a row, outermost first (without `$`). */
export function ancestorIds(id: string): string[] {
  const out: string[] = [];
  let quoted = false;
  for (let i = 1; i < id.length; i++) {
    const c = id[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') {
      quoted = true;
    } else if ((c === '.' || c === '[') && i > 1) {
      out.push(id.slice(0, i));
    }
  }
  return out;
}

function keep(rows: Row[], only: ReadonlySet<string>): Row[] {
  const wanted = new Set(only);
  for (const id of only) for (const above of ancestorIds(id)) wanted.add(above);
  return rows.filter((r) => wanted.has(r.id));
}

/** Sets position and siblings among the rows kept. */
function numbered(rows: Row[]): Row[] {
  const counts = new Map<string | undefined, number>();
  for (const row of rows) {
    const n = (counts.get(row.parent) ?? 0) + 1;
    counts.set(row.parent, n);
    row.position = n;
  }
  for (const row of rows) row.siblings = counts.get(row.parent)!;
  return rows;
}

const PREVIEW = 60;
const SHOWN = 4;

/** A closed object or list in a few words, at most 60 characters. */
export function preview(value: Json): string {
  const kind = kindOf(value);
  let text: string;
  if (kind === 'list') {
    const items = value as Json[];
    if (items.length === 0) return '[]';
    const parts = items.slice(0, SHOWN).map(brief);
    if (items.length > SHOWN) parts.push('…');
    text = `[${items.length}] ${parts.join(', ')}`;
  } else if (kind === 'object') {
    const fields = value as Fields;
    const names = Object.keys(fields).sort();
    if (names.length === 0) return '{}';
    const parts = names.slice(0, SHOWN).map((name) => `${name}: ${brief(fields[name])}`);
    if (names.length > SHOWN) parts.push('…');
    text = `{ ${parts.join(', ')} }`;
  } else {
    text = showValue(value);
  }
  return text.length > PREVIEW ? `${text.slice(0, PREVIEW - 1)}…` : text;
}

function brief(value: Json): string {
  const kind = kindOf(value);
  if (kind === 'list') return `[${(value as Json[]).length}]`;
  if (kind === 'object') return Object.keys(value as Fields).length === 0 ? '{}' : '{…}';
  return showValue(value);
}

/**
 * What Copy and Path put on the clipboard: a string as its text, any other value as JSON.
 * The path of a row under "each element" is its id (`$.legs[*].m`); a removed row has no path here.
 */
export function copyText(row: Row, what: 'value' | 'path'): string {
  if (what === 'path') {
    if (row.change === 'removed') return '';
    const path = formatPath(row.path);
    return path === row.id ? path : row.id;
  }
  const value = row.value;
  if (value === undefined) return '';
  return typeof value === 'string' ? value : formatJson(value);
}

/**
 * A field has a history unless it is only in the other version or stands for every element of a list
 * (its id then differs from its path; a field named `*` keeps its history).
 */
export function hasFieldHistory(row: Row | undefined): row is Row {
  return row !== undefined && row.change !== 'removed' && formatPath(row.path) === row.id;
}
