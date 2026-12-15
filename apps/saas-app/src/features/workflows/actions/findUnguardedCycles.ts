import type { WorkflowDoc } from '../../../api/workflows';

/**
 * The cycles of automatic transitions without a criterion in one workflow:
 * what cyoda-go refuses at import unless `allowCycles` is set. A transition
 * counts when it is not manual, not disabled and has no criterion; a scheduled
 * one counts too. There is one cycle per group of states that lead round to
 * each other: a walk by those transitions from the group's first state in the
 * workflow through every state of the group, closed by the shortest way back,
 * so that it ends where it starts.
 */
export function findUnguardedCycles(doc: WorkflowDoc): string[][] {
  const states = Object.keys(doc.states ?? {});
  const known = new Set(states);
  const next = new Map<string, string[]>(states.map((s) => [s, []]));
  for (const s of states) {
    for (const t of doc.states[s]?.transitions ?? []) {
      const guarded = t.manual !== false || t.disabled === true || (t.criterion !== undefined && t.criterion !== null);
      if (!guarded && known.has(t.next)) next.get(s)!.push(t.next);
    }
  }

  // Tarjan's strongly connected components.
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const groups: string[][] = [];
  const visit = (v: string) => {
    index.set(v, index.size);
    low.set(v, index.get(v)!);
    stack.push(v);
    onStack.add(v);
    for (const w of next.get(v)!) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const group: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        group.push(w);
      } while (w !== v);
      groups.push(group);
    }
  };
  for (const s of states) if (!index.has(s)) visit(s);

  const cycles: string[][] = [];
  for (const group of groups) {
    const members = new Set(group);
    const start = states.find((s) => members.has(s))!;
    if (group.length === 1 && !next.get(start)!.includes(start)) continue;
    cycles.push(walkThrough(start, members, next));
  }
  return cycles.sort((a, b) => states.indexOf(a[0]) - states.indexOf(b[0]));
}

function walkThrough(start: string, members: Set<string>, next: Map<string, string[]>): string[] {
  const walk = [start];
  const seen = new Set(walk);
  let at = start;
  while (seen.size < members.size) {
    const way = shortestWay(at, (s) => !seen.has(s), members, next);
    if (way.length === 0) break; // not when members lead round to each other
    way.forEach((s) => seen.add(s));
    walk.push(...way);
    at = way[way.length - 1];
  }
  // A group of one state has a transition to itself.
  walk.push(...(at === start ? [start] : shortestWay(at, (s) => s === start, members, next)));
  return walk;
}

/** The states after `from` on a shortest way within members to a wanted state, [] if there is none. */
function shortestWay(from: string, wanted: (s: string) => boolean, members: Set<string>, next: Map<string, string[]>): string[] {
  const before = new Map<string, string>([[from, from]]);
  const queue = [from];
  while (queue.length > 0) {
    const v = queue.shift()!;
    for (const w of next.get(v)!) {
      if (!members.has(w) || before.has(w)) continue;
      before.set(w, v);
      if (wanted(w)) {
        const way: string[] = [];
        for (let u = w; u !== from; u = before.get(u)!) way.unshift(u);
        return way;
      }
      queue.push(w);
    }
  }
  return [];
}
