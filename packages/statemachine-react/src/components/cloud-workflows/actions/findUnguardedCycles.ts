import type { WorkflowDoc } from '../../../gateways';

/**
 * The cycles of automatic transitions without a criterion in one workflow:
 * what cyoda-go refuses at import unless `allowCycles` is set. A transition
 * counts when it is not manual, not disabled and has no criterion; a scheduled
 * one counts too. Each cycle is a list of states that ends where it starts,
 * one per group of states that lead round to each other, shortest first from
 * the group's first state in the workflow.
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
    cycles.push(shortestWayBack(start, members, next));
  }
  return cycles.sort((a, b) => states.indexOf(a[0]) - states.indexOf(b[0]));
}

function shortestWayBack(start: string, members: Set<string>, next: Map<string, string[]>): string[] {
  const from = new Map<string, string>();
  const queue = [start];
  while (queue.length > 0) {
    const v = queue.shift()!;
    for (const w of next.get(v)!) {
      if (!members.has(w)) continue;
      if (w === start) {
        const way: string[] = [];
        for (let u = v; u !== start; u = from.get(u)!) way.unshift(u);
        return [start, ...way, start];
      }
      if (!from.has(w)) {
        from.set(w, v);
        queue.push(w);
      }
    }
  }
  return [start, start];
}
