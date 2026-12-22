import { showValue } from './json';
import { ancestorIds, visibleRows, type Row, type RowsInput } from './rows';

export interface Found {
  /** Row ids in row order. */
  here: string[];
  /** Matches in set fields (and shown unset ones) outside the part that is open alone. */
  outside: number;
  /** Matches in unset fields that are not shown. */
  unset: number;
}

const NONE: Found = { here: [], outside: 0, unset: 0 };

/** Finds field names, leaf values and paths. `open` has no influence. */
export function findInEntity(query: string, input: RowsInput): Found {
  const q = query.trim().toLowerCase();
  if (q === '') return { ...NONE, here: [] };
  const wantsPath = q.includes('.') || q.includes('[') || q.startsWith('$');
  const all: RowsInput = { ...input, open: new Set(), openAll: true, only: undefined, showUnset: true };
  const matches = (row: Row): boolean => row.change !== 'removed' && matchesRow(row, q, wantsPath);

  const inside = visibleRows(all);
  const found: Found = { here: [], outside: 0, unset: 0 };
  const insideIds = new Set<string>();
  for (const row of inside) {
    insideIds.add(row.id);
    if (!matches(row)) continue;
    if (row.set || input.showUnset) found.here.push(row.id);
    else found.unset++;
  }
  if (input.root.length > 0) {
    for (const row of visibleRows({ ...all, root: [] })) {
      if (insideIds.has(row.id) || (!row.set && !input.showUnset)) continue;
      if (matches(row)) found.outside++;
    }
  }
  return found;
}

function matchesRow(row: Row, q: string, wantsPath: boolean): boolean {
  if (typeof row.name === 'string' && row.name !== '*' && row.name.toLowerCase().includes(q)) return true;
  if (row.set && row.shape === 'leaf' && row.value !== undefined && valueText(row.value).toLowerCase().includes(q)) return true;
  if (!wantsPath) return false;
  const id = row.id.toLowerCase();
  return pathMatches(id, q) || pathMatches(withAnyPosition(id), q);
}

function valueText(value: NonNullable<Row['value']> | null): string {
  return typeof value === 'string' ? value : showValue(value);
}

function pathMatches(path: string, q: string): boolean {
  if (q.startsWith('$')) return path === q;
  if (!path.endsWith(q)) return false;
  const before = path.length - q.length;
  const first = q[0];
  return first === '.' || first === '[' || path[before - 1] === '.';
}

/** The id with every list position written as `[*]`. */
function withAnyPosition(id: string): string {
  let out = '';
  let quoted = false;
  for (let i = 0; i < id.length; i++) {
    const c = id[i];
    if (quoted) {
      out += c;
      if (c === '\\' && i + 1 < id.length) out += id[++i];
      else if (c === '"') quoted = false;
    } else if (c === '"') {
      quoted = true;
      out += c;
    } else if (c === '[') {
      const end = id.indexOf(']', i);
      const inner = end < 0 ? '' : id.slice(i + 1, end);
      if (/^-?\d+$/.test(inner)) {
        out += '[*]';
        i = end;
      } else out += c;
    } else out += c;
  }
  return out;
}

/** Every ancestor row of the ids, so opening them shows each one. */
export function parentsOf(ids: string[]): Set<string> {
  const out = new Set<string>();
  for (const id of ids) for (const above of ancestorIds(id)) out.add(above);
  return out;
}

/** The text in pieces; the pieces that equal the query (ignoring case) have `hit` set. */
export function splitMatch(text: string, query: string): { text: string; hit: boolean }[] {
  const q = query.trim().toLowerCase();
  if (q === '') return [{ text, hit: false }];
  const lower = text.toLowerCase();
  // Lowercasing can change the length of some characters; then positions do not line up.
  if (lower.length !== text.length) return [{ text, hit: false }];
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (let i = lower.indexOf(q); i >= 0; i = lower.indexOf(q, at)) {
    if (i > at) out.push({ text: text.slice(at, i), hit: false });
    out.push({ text: text.slice(i, i + q.length), hit: true });
    at = i + q.length;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out.length > 0 ? out : [{ text, hit: false }];
}
