import { hasOwn, kindOf, sameValue, showValue, type Json } from './json';
import type { Path } from './path';

export type ChangeKind = 'changed' | 'added' | 'removed';

export interface DiffNode {
  /** An object or list with changes inside is 'same' with `inside` above 0. */
  state: 'same' | ChangeKind;
  /** The number of changes below this node. An added, removed or changed node has none below it. */
  inside: number;
  before?: Json;
  after?: Json;
  /** For two objects: every field of either, sorted by name. */
  fields?: Map<string, DiffNode>;
  /** For two lists: every element of both, in the order of `after`, removed ones where they stood. */
  elements?: { before?: number; after?: number; node: DiffNode }[];
}

export interface Change {
  kind: ChangeKind;
  /** The path in `after`; for 'removed' the path in `before`. */
  path: Path;
  /** The path in `before`, when it differs from `path` because an element moved. */
  beforePath?: Path;
  before?: Json;
  after?: Json;
}

/** Above this many pairs of elements to look at, a list is paired by position. */
const LIMIT = 1_000_000;

/** From this share of equal leaves on, two elements count as the same element. */
const SIMILAR = 0.5;

type Fields = { [field: string]: Json };

/**
 * Compares two values. A change of kind is one change with both whole
 * values; an added or removed object or list is one change, not one per leaf.
 */
export function compare(before: Json, after: Json): DiffNode {
  const kind = kindOf(before);
  if (kind !== kindOf(after)) return { state: 'changed', inside: 0, before, after };
  if (kind === 'object') return compareObjects(before as Fields, after as Fields);
  if (kind === 'list') return compareLists(before as Json[], after as Json[]);
  return { state: sameValue(before, after) ? 'same' : 'changed', inside: 0, before, after };
}

/** The changes, depth first, fields by name, elements in the order of `elements`. */
export function changesOf(diff: DiffNode): Change[] {
  const out: Change[] = [];
  walk(diff, [], [], out);
  return out;
}

function walk(node: DiffNode, path: Path, beforePath: Path, out: Change[]): void {
  switch (node.state) {
    case 'added':
      out.push({ kind: 'added', path, after: node.after });
      return;
    case 'removed':
      out.push({ kind: 'removed', path: beforePath, before: node.before });
      return;
    case 'changed': {
      const change: Change = { kind: 'changed', path, before: node.before, after: node.after };
      if (!samePath(path, beforePath)) change.beforePath = beforePath;
      out.push(change);
      return;
    }
  }
  if (node.inside === 0) return;
  for (const [name, child] of node.fields ?? []) walk(child, [...path, name], [...beforePath, name], out);
  for (const element of node.elements ?? []) {
    const inAfter = element.after === undefined ? undefined : [...path, element.after];
    const inBefore = element.before === undefined ? undefined : [...beforePath, element.before];
    walk(element.node, inAfter ?? inBefore!, inBefore ?? inAfter!, out);
  }
}

function samePath(a: Path, b: Path): boolean {
  return a.length === b.length && a.every((step, i) => step === b[i]);
}

/** Changes the node counts for in its parent: itself, if changed, and what is inside. */
function count(node: DiffNode): number {
  return (node.state === 'same' ? 0 : 1) + node.inside;
}

const added = (after: Json): DiffNode => ({ state: 'added', inside: 0, after });
const removed = (before: Json): DiffNode => ({ state: 'removed', inside: 0, before });

function compareObjects(before: Fields, after: Fields): DiffNode {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const fields = new Map<string, DiffNode>();
  let inside = 0;
  for (const name of names) {
    const inBefore = hasOwn(before, name);
    const inAfter = hasOwn(after, name);
    const node =
      inBefore && inAfter ? compare(before[name], after[name]) : inAfter ? added(after[name]) : removed(before[name]);
    fields.set(name, node);
    inside += count(node);
  }
  return { state: 'same', inside, before, after, fields };
}

/**
 * Lists are matched by content before they are compared:
 * 1. the equal beginning and end are cut off;
 * 2. equal elements of the rest are matched by longest common subsequence;
 * 3. in each gap between matches, elements are paired in order when both
 *    sides have as many, otherwise each with the most similar one, keeping
 *    the order, from half of the leaves equal;
 * 4. the rest are additions and removals.
 * With more than LIMIT pairs to look at, the rest is paired by position.
 */
function compareLists(before: Json[], after: Json[]): DiffNode {
  const pairs = matchElements(before, after);
  const elements: NonNullable<DiffNode['elements']> = [];
  let a = 0;
  let b = 0;
  const flush = (untilA: number, untilB: number) => {
    for (; a < untilA; a++) elements.push({ before: a, node: removed(before[a]) });
    for (; b < untilB; b++) elements.push({ after: b, node: added(after[b]) });
  };
  for (const [pa, pb] of pairs) {
    flush(pa, pb);
    elements.push({ before: pa, after: pb, node: compare(before[pa], after[pb]) });
    a = pa + 1;
    b = pb + 1;
  }
  flush(before.length, after.length);
  const inside = elements.reduce((sum, element) => sum + count(element.node), 0);
  return { state: 'same', inside, before, after, elements };
}

/** Pairs of indices (before, after) that are one element, in increasing order on both sides. */
function matchElements(before: Json[], after: Json[]): [number, number][] {
  let start = 0;
  while (start < before.length && start < after.length && sameValue(before[start], after[start])) start++;
  let endA = before.length;
  let endB = after.length;
  while (endA > start && endB > start && sameValue(before[endA - 1], after[endB - 1])) {
    endA--;
    endB--;
  }

  const pairs: [number, number][] = [];
  for (let i = 0; i < start; i++) pairs.push([i, i]);

  // Equal elements of the rest, then the gaps between them.
  const equal = commonSubsequence(before.slice(start, endA), after.slice(start, endB)).map(
    ([i, j]): [number, number] => [i + start, j + start],
  );
  const gaps: { a: number; b: number; lengthA: number; lengthB: number }[] = [];
  let a = start;
  let b = start;
  for (const [i, j] of [...equal, [endA, endB]]) {
    gaps.push({ a, b, lengthA: i - a, lengthB: j - b });
    a = i + 1;
    b = j + 1;
  }
  const toLookAt = gaps.reduce((sum, g) => sum + (g.lengthA === g.lengthB ? 0 : g.lengthA * g.lengthB), 0);
  const byPosition = toLookAt > LIMIT;

  gaps.forEach((gap, k) => {
    if (gap.lengthA === gap.lengthB || byPosition) {
      for (let i = 0; i < Math.min(gap.lengthA, gap.lengthB); i++) pairs.push([gap.a + i, gap.b + i]);
    } else {
      for (const [i, j] of pairSimilar(before.slice(gap.a, gap.a + gap.lengthA), after.slice(gap.b, gap.b + gap.lengthB)))
        pairs.push([gap.a + i, gap.b + j]);
    }
    if (k < equal.length) pairs.push(equal[k]);
  });

  for (let k = 0; endA + k < before.length; k++) pairs.push([endA + k, endB + k]);
  return pairs;
}

/** A canonical text: equal for two values exactly when `sameValue` says they are. */
function canonical(value: Json): string {
  switch (kindOf(value)) {
    case 'list':
      return `[${(value as Json[]).map(canonical).join(',')}]`;
    case 'object': {
      const fields = value as Fields;
      const names = Object.keys(fields).sort();
      return `{${names.map((n) => `${JSON.stringify(n)}:${canonical(fields[n])}`).join(',')}}`;
    }
    default:
      return showValue(value);
  }
}

/**
 * Longest common subsequence of equal elements (Hunt–Szymanski). Gives up,
 * finding none, when there are more than LIMIT equal pairs to look at.
 */
function commonSubsequence(before: Json[], after: Json[]): [number, number][] {
  if (before.length === 0 || after.length === 0) return [];
  const ids = new Map<string, number>();
  const idOf = (value: Json) => {
    const text = canonical(value);
    let id = ids.get(text);
    if (id === undefined) {
      id = ids.size;
      ids.set(text, id);
    }
    return id;
  };
  const positions = new Map<number, number[]>();
  after.forEach((value, j) => {
    const id = idOf(value);
    const list = positions.get(id);
    if (list) list.push(j);
    else positions.set(id, [j]);
  });
  const idsBefore = before.map(idOf);
  let total = 0;
  for (const id of idsBefore) total += positions.get(id)?.length ?? 0;
  if (total === 0 || total > LIMIT) return [];

  interface Link { i: number; j: number; previous?: Link }
  const tails: number[] = [];
  const links: Link[] = [];
  idsBefore.forEach((id, i) => {
    const list = positions.get(id);
    if (!list) return;
    for (let p = list.length - 1; p >= 0; p--) {
      const j = list[p];
      let low = 0;
      let high = tails.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (tails[mid] < j) low = mid + 1;
        else high = mid;
      }
      tails[low] = j;
      links[low] = { i, j, previous: low > 0 ? links[low - 1] : undefined };
    }
  });
  const result: [number, number][] = [];
  for (let link: Link | undefined = links[links.length - 1]; link; link = link.previous) result.push([link.i, link.j]);
  return result.reverse();
}

/** Each leaf of a value by its path: simple values, empty objects and empty lists. */
function leaves(value: Json, prefix: string, out: Map<string, string>): Map<string, string> {
  const kind = kindOf(value);
  if (kind === 'list' && (value as Json[]).length > 0) {
    (value as Json[]).forEach((item, i) => leaves(item, `${prefix}[${i}]`, out));
  } else if (kind === 'object' && Object.keys(value as Fields).length > 0) {
    const fields = value as Fields;
    for (const name of Object.keys(fields)) leaves(fields[name], `${prefix}.${JSON.stringify(name)}`, out);
  } else {
    out.set(prefix, showValue(value));
  }
  return out;
}

/** Leaves equal at the same path, out of the distinct leaf paths of either. */
function share(x: Map<string, string>, y: Map<string, string>): number {
  const [small, large] = x.size <= y.size ? [x, y] : [y, x];
  let common = 0;
  let equal = 0;
  for (const [path, text] of small) {
    const other = large.get(path);
    if (other === undefined) continue;
    common++;
    if (other === text) equal++;
  }
  return equal / (x.size + y.size - common);
}

/**
 * Pairs elements of a gap with the most similar ones, keeping the order:
 * the pairing with the highest total share, using only pairs from SIMILAR on.
 */
function pairSimilar(before: Json[], after: Json[]): [number, number][] {
  const n = before.length;
  const m = after.length;
  if (n === 0 || m === 0) return [];
  const leavesBefore = before.map((v) => leaves(v, '', new Map()));
  const leavesAfter = after.map((v) => leaves(v, '', new Map()));
  const shares = new Float64Array(n * m);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) shares[i * m + j] = share(leavesBefore[i], leavesAfter[j]);

  // best[i][j]: the highest total share pairing the first i of before with the first j of after.
  const width = m + 1;
  const best = new Float64Array((n + 1) * width);
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      let value = Math.max(best[(i - 1) * width + j], best[i * width + j - 1]);
      const s = shares[(i - 1) * m + j - 1];
      if (s >= SIMILAR) value = Math.max(value, best[(i - 1) * width + j - 1] + s);
      best[i * width + j] = value;
    }
  }
  const result: [number, number][] = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const s = shares[(i - 1) * m + j - 1];
    if (s >= SIMILAR && best[i * width + j] === best[(i - 1) * width + j - 1] + s) {
      result.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (best[i * width + j] === best[(i - 1) * width + j]) {
      i--;
    } else {
      j--;
    }
  }
  return result.reverse();
}
