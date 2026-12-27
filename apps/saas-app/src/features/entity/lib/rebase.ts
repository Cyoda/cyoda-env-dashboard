import { changesOf, compare, type Change } from './compare';
import { getAt, kindOf, sameValue, type Json } from './json';
import { removeAt, setAt } from './draft';
import { isInside, type Path } from '../../../api/schema/path';

/**
 * My changes moved onto a newer version. `data` is theirs with every change
 * of mine that could be placed. `overlapping`: mine where they changed the
 * same place differently; theirs stays. `unplaced`: mine inside a list whose
 * elements no longer line up, so a position would name another element.
 */
export interface Rebased {
  data: Json;
  overlapping: Change[];
  unplaced: Change[];
}

/** The path of a change in the version both sides started from. */
const basePath = (c: Change): Path => c.beforePath ?? c.path;

/** One path at, above or below the other. */
const related = (a: Path, b: Path) => isInside(a, b) || isInside(b, a);

const strictlyInside = (path: Path, parent: Path) => path.length > parent.length && isInside(path, parent);

/** The lists in which elements were added or removed (which is also how a change of order shows). */
function reshapedLists(changes: Change[]): Path[] {
  const lists: Path[] = [];
  for (const c of changes) {
    if (c.kind !== 'changed' && typeof c.path[c.path.length - 1] === 'number') lists.push(c.path.slice(0, -1));
  }
  return lists;
}

/** The shortest of the lists the path lies inside. */
function outermost(path: Path, lists: Path[]): Path | undefined {
  let found: Path | undefined;
  for (const list of lists) {
    if (strictlyInside(path, list) && (found === undefined || list.length < found.length)) found = list;
  }
  return found;
}

/** The change with its paths taken below the first `n` steps. */
function below(c: Change, n: number): Change {
  const moved: Change = { ...c, path: c.path.slice(n) };
  if (c.beforePath !== undefined) moved.beforePath = c.beforePath.slice(n);
  return moved;
}

/**
 * The value after the changes, from the value before them. Paths are relative
 * to the value: in the value after the changes, except for removals, which
 * `changesOf` gives in the value before.
 */
function replay(value: Json | undefined, changes: Change[]): Json | undefined {
  const whole = changes.find((c) => c.path.length === 0);
  if (whole) return whole.kind === 'removed' ? undefined : whole.after;
  if (value === undefined || changes.length === 0) return value;
  const kind = kindOf(value);
  if (kind === 'object') return replayObject(value, changes);
  if (kind === 'list') return replayList(value as Json[], changes);
  return value;
}

function replayObject(value: Json, changes: Change[]): Json {
  const byField = new Map<string, Change[]>();
  for (const c of changes) {
    const name = String(c.path[0]);
    const list = byField.get(name);
    if (list) list.push(below(c, 1));
    else byField.set(name, [below(c, 1)]);
  }
  let out = value;
  for (const [name, inside] of byField) {
    const next = replay(getAt(out, [name]), inside);
    out = next === undefined ? removeAt(out, [name]) : setAt(out, [name], next);
  }
  return out;
}

/**
 * `compare` pairs list elements in the same order on both sides, so the list
 * after is the one before without its removed elements, with the added ones
 * at their positions; the others keep their order.
 */
function replayList(list: Json[], changes: Change[]): Json[] {
  const added = new Map<number, Json>();
  const removed = new Set<number>();
  const deeper: Change[] = [];
  for (const c of changes) {
    if (c.path.length === 1 && c.kind === 'added') added.set(c.path[0] as number, c.after as Json);
    else if (c.path.length === 1 && c.kind === 'removed') removed.add(c.path[0] as number);
    else deeper.push(c);
  }
  const kept = list.map((_, i) => i).filter((i) => !removed.has(i));
  const out: Json[] = [];
  const position = new Map<number, number>();
  let k = 0;
  for (let j = 0; j < kept.length + added.size; j++) {
    if (added.has(j)) {
      out.push(added.get(j) as Json);
    } else {
      position.set(kept[k], j);
      out.push(list[kept[k]]);
      k++;
    }
  }
  const byElement = new Map<number, Change[]>();
  for (const c of deeper) {
    const j = c.kind === 'removed' ? position.get(c.path[0] as number) : (c.path[0] as number);
    if (j === undefined || j >= out.length) continue;
    const group = byElement.get(j);
    if (group) group.push(below(c, 1));
    else byElement.set(j, [below(c, 1)]);
  }
  for (const [j, inside] of byElement) out[j] = replay(out[j], inside) as Json;
  return out;
}

/**
 * Moves my changes, made on `loaded`, onto `theirs`, a newer version of the
 * same entity. Neither side is applied silently over the other: where both
 * changed the same place differently, theirs stays and mine is returned in
 * `overlapping`. The same change on both sides is no conflict. A list in
 * which I added or removed elements is placed whole, and only if they did
 * not change it. Neither input is changed, and it never throws: what it
 * cannot place is in `unplaced`.
 */
export function rebase(mine: Change[], loaded: Json, theirs: Json): Rebased {
  const result: Rebased = { data: theirs, overlapping: [], unplaced: [] };
  if (mine.length === 0) return result;
  const their = changesOf(compare(loaded, theirs));
  const theirLists = reshapedLists(their);
  const myLists = reshapedLists(mine);

  // A list of mine is decided once, for every change of mine inside it.
  type Outcome = 'placed' | 'same' | 'overlapping' | 'unplaced';
  const listOutcome = new Map<string, Outcome>();
  const decide = (list: Path): Outcome => {
    // Inside a list they reshaped, a position may name another element now.
    if (outermost(list, theirLists) !== undefined) return 'unplaced';
    const inside = mine.filter((c) => strictlyInside(c.path, list)).map((c) => below(c, list.length));
    const myList = replay(getAt(loaded, list), inside);
    const touching = their.filter((t) => related(basePath(t), list));
    const theirList = getAt(theirs, list);
    if (touching.length === 0 && myList !== undefined) {
      result.data = setAt(result.data, list, myList);
      return 'placed';
    }
    if (myList !== undefined && theirList !== undefined && sameValue(theirList, myList)) return 'same';
    if (touching.some((t) => isInside(list, basePath(t)))) return 'overlapping';
    return 'unplaced';
  };
  const decideList = (list: Path): Outcome => {
    const key = JSON.stringify(list);
    let outcome = listOutcome.get(key);
    if (outcome === undefined) {
      try {
        outcome = decide(list);
      } catch {
        // Rebase never throws: what it cannot place is given back.
        outcome = 'unplaced';
      }
      listOutcome.set(key, outcome);
    }
    return outcome;
  };

  for (const m of mine) {
    const myList = outermost(m.path, myLists);
    if (myList !== undefined) {
      const outcome = decideList(myList);
      if (outcome === 'overlapping') result.overlapping.push(m);
      else if (outcome === 'unplaced') result.unplaced.push(m);
      continue;
    }
    const path = basePath(m);
    if (outermost(path, theirLists) !== undefined) {
      result.unplaced.push(m);
      continue;
    }
    const touching = their.filter((t) => related(basePath(t), path));
    if (touching.length === 0) {
      try {
        result.data = m.kind === 'removed' ? removeAt(result.data, m.path) : setAt(result.data, m.path, m.after as Json);
      } catch {
        result.unplaced.push(m);
      }
      continue;
    }
    const t = touching[0];
    const theirPath = basePath(t);
    const same =
      touching.length === 1 &&
      t.kind === m.kind &&
      theirPath.length === path.length &&
      isInside(theirPath, path) &&
      (m.kind === 'removed' || sameValue(t.after as Json, m.after as Json));
    if (!same) result.overlapping.push(m);
  }
  return result;
}

/**
 * Where a change of mine goes on their version when it can be put there
 * exactly: a place with no list position, in an object that both their
 * version and the data to send have. Undefined otherwise: then it is redone
 * by hand.
 */
export function exactPlace(change: Change, theirs: Json, data: Json): Path | undefined {
  const target = change.kind === 'added' ? change.path : (change.beforePath ?? change.path);
  if (target.length === 0 || target.some((step) => typeof step === 'number')) return undefined;
  const isObject = (value: Json | undefined) => value !== undefined && kindOf(value) === 'object';
  const parent = target.slice(0, -1);
  return isObject(getAt(theirs, parent)) && isObject(getAt(data, parent)) ? target : undefined;
}

/** Whether the data holds my value of a change at a place: my value, or nothing there for a removal. */
export function mineAt(change: Change, at: Path, data: Json): boolean {
  const now = getAt(data, at);
  const mine = change.kind === 'removed' ? undefined : change.after;
  return mine === undefined ? now === undefined : now !== undefined && sameValue(now, mine);
}

/**
 * The overlapping changes whose value of mine the data does not hold: theirs
 * is there, or the change has no exact place any more. Ending the edit would
 * lose them.
 */
export function undecided(overlapping: readonly Change[], theirs: Json, data: Json): Change[] {
  return overlapping.filter((c) => {
    const at = exactPlace(c, theirs, data);
    return at === undefined || !mineAt(c, at, data);
  });
}

/** The changes left to redo after another rebase, one per path: the newest entry of a path wins. */
export function keepRedo(before: Change[], added: Change[]): Change[] {
  const out = new Map<string, Change>();
  for (const change of [...before, ...added]) {
    const key = JSON.stringify(change.path);
    // A later entry replaces the earlier one in its place.
    out.set(key, change);
  }
  return [...out.values()];
}
