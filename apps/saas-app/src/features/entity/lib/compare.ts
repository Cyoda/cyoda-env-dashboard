import { hasOwn, kindOf, sameValue, showValue, type Json } from './json';
import type { Path } from '../../../api/schema/path';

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

/**
 * What one `compare` may spend on matching list elements, in leaf comparisons
 * (and equal pairs looked at), over all its lists together. Beyond it, lists
 * are paired by position: less helpful, still true, and the page stays responsive.
 */
const BUDGET = 5_000_000;

interface Work {
  left: number;
  /** Set once a gap did not fit: every later gap is paired by position. */
  byPosition: boolean;
}

/** From this share of equal leaves on, two elements count as the same element. */
const SIMILAR = 0.5;

type Fields = { [field: string]: Json };

/**
 * Compares two values. A change of kind is one change with both whole
 * values; an added or removed object or list is one change, not one per leaf.
 */
export function compare(before: Json, after: Json): DiffNode {
  return compareWith(before, after, { left: BUDGET, byPosition: false });
}

function compareWith(before: Json, after: Json, work: Work): DiffNode {
  const kind = kindOf(before);
  if (kind !== kindOf(after)) return { state: 'changed', inside: 0, before, after };
  if (kind === 'object') return compareObjects(before as Fields, after as Fields, work);
  if (kind === 'list') return compareLists(before as Json[], after as Json[], work);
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

function compareObjects(before: Fields, after: Fields, work: Work): DiffNode {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const fields = new Map<string, DiffNode>();
  let inside = 0;
  for (const name of names) {
    const inBefore = hasOwn(before, name);
    const inAfter = hasOwn(after, name);
    const node =
      inBefore && inAfter ? compareWith(before[name], after[name], work) : inAfter ? added(after[name]) : removed(before[name]);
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
 * A gap the budget cannot cover is paired by position, and so is every later one.
 */
function compareLists(before: Json[], after: Json[], work: Work): DiffNode {
  const pairs = matchElements(before, after, work);
  const elements: NonNullable<DiffNode['elements']> = [];
  let a = 0;
  let b = 0;
  const flush = (untilA: number, untilB: number) => {
    for (; a < untilA; a++) elements.push({ before: a, node: removed(before[a]) });
    for (; b < untilB; b++) elements.push({ after: b, node: added(after[b]) });
  };
  for (const [pa, pb] of pairs) {
    flush(pa, pb);
    elements.push({ before: pa, after: pb, node: compareWith(before[pa], after[pb], work) });
    a = pa + 1;
    b = pb + 1;
  }
  flush(before.length, after.length);
  const inside = elements.reduce((sum, element) => sum + count(element.node), 0);
  return { state: 'same', inside, before, after, elements };
}

/** Pairs of indices (before, after) that are one element, in increasing order on both sides. */
function matchElements(before: Json[], after: Json[], work: Work): [number, number][] {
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
  const equal = commonSubsequence(before.slice(start, endA), after.slice(start, endB), work).map(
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
  gaps.forEach((gap, k) => {
    const gapA = before.slice(gap.a, gap.a + gap.lengthA);
    const gapB = after.slice(gap.b, gap.b + gap.lengthB);
    if (gap.lengthA === gap.lengthB || !afford(gapA, gapB, work)) {
      for (let i = 0; i < Math.min(gap.lengthA, gap.lengthB); i++) pairs.push([gap.a + i, gap.b + i]);
    } else {
      for (const [i, j] of pairSimilar(gapA, gapB)) pairs.push([gap.a + i, gap.b + j]);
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
 * Whether the budget covers pairing a gap by similarity, and if so takes it.
 * Comparing two elements looks at each leaf of the one with fewer leaves.
 */
function afford(before: Json[], after: Json[], work: Work): boolean {
  if (work.byPosition) return false;
  if (before.length === 0 || after.length === 0) return true;
  if (before.length * after.length > work.left) {
    work.byPosition = true;
    return false;
  }
  // The sum over all pairs of the smaller leaf count, from sorted counts.
  const counts = after.map(countLeaves).sort((x, y) => x - y);
  const sums = [0];
  for (const c of counts) sums.push(sums[sums.length - 1] + c);
  let cost = 0;
  for (const value of before) {
    const c = countLeaves(value);
    let low = 0;
    let high = counts.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (counts[mid] < c) low = mid + 1;
      else high = mid;
    }
    cost += sums[low] + c * (counts.length - low);
    if (cost > work.left) {
      work.byPosition = true;
      return false;
    }
  }
  work.left -= cost;
  return true;
}

/**
 * Longest common subsequence of equal elements (Hunt–Szymanski). Each equal
 * pair looked at costs one from the budget; if they do not fit, it finds none.
 */
function commonSubsequence(before: Json[], after: Json[], work: Work): [number, number][] {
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
  if (total === 0 || total > work.left) return [];
  work.left -= total;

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

/** The number of leaves, as `leaves` finds them. */
function countLeaves(value: Json): number {
  const kind = kindOf(value);
  let count = 0;
  if (kind === 'list' && (value as Json[]).length > 0) {
    for (const item of value as Json[]) count += countLeaves(item);
    return count;
  }
  if (kind === 'object') {
    const fields = value as Fields;
    for (const name of Object.keys(fields)) count += countLeaves(fields[name]);
  }
  return count === 0 ? 1 : count;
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
 * Pairs each element of a gap with the most similar one not yet paired,
 * keeping the order: pairs are taken by falling share, from SIMILAR on, and
 * one that would cross a pair already taken is left out. Most similar first,
 * so a near twin is never given up for a higher total of weaker pairs.
 */
function pairSimilar(before: Json[], after: Json[]): [number, number][] {
  const n = before.length;
  const m = after.length;
  if (n === 0 || m === 0) return [];
  const leavesBefore = before.map((v) => leaves(v, '', new Map()));
  const leavesAfter = after.map((v) => leaves(v, '', new Map()));
  // Candidates by share; within one share they come by before, then after index.
  const byShare = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const s = share(leavesBefore[i], leavesAfter[j]);
      if (s < SIMILAR) continue;
      const list = byShare.get(s);
      if (list) list.push(i * m + j);
      else byShare.set(s, [i * m + j]);
    }
  }
  const shares = [...byShare.keys()].sort((x, y) => y - x);
  // Pairs taken, sorted by before index; their after indices then rise too.
  const taken: [number, number][] = [];
  const most = Math.min(n, m);
  for (const s of shares) {
    for (const candidate of byShare.get(s)!) {
      const i = Math.floor(candidate / m);
      const j = candidate - i * m;
      let low = 0;
      let high = taken.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (taken[mid][0] < i) low = mid + 1;
        else high = mid;
      }
      const next = taken[low];
      const previous = taken[low - 1];
      if (next && next[0] === i) continue;
      if ((previous && previous[1] >= j) || (next && next[1] <= j)) continue;
      taken.splice(low, 0, [i, j]);
      if (taken.length === most) return taken;
    }
  }
  return taken;
}
