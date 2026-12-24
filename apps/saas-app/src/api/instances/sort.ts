/**
 * How cyoda-go sorts the result of a search: by a meta field (`@creationDate`) or a data path
 * (`$.customer.address.city`), ascending or descending. Absent values come last; the entity id ascending
 * settles ties. A path with `[*]` or a list position is refused, so such a field is not offered.
 */

export interface Sort {
  /** `@id`, `@state`, `@creationDate`, `@lastUpdateTime`, or a data path from `$.`. */
  path: string;
  order: 'asc' | 'desc';
}

/** The meta fields the list shows that cyoda-go sorts by. */
export const META_SORT = {
  entityId: '@id',
  state: '@state',
  creationDate: '@creationDate',
  lastUpdateTime: '@lastUpdateTime',
} as const;

const META = new Set<string>(Object.values(META_SORT));
const DATA_PATH = /^\$(\.[A-Za-z0-9_-]+)+$/;

/** Whether cyoda-go sorts by this path: a meta field above, or a data path without a list in it. */
export function sortable(path: string): boolean {
  return META.has(path) || DATA_PATH.test(path);
}

/** The sort as cyoda-go's `sort` parameter, and as the history entry keeps it: `@creationDate:desc`. */
export function sortParam(sort: Sort): string {
  return `${sort.path}:${sort.order}`;
}

/** A sort kept in the history entry; undefined for anything else. */
export function readSort(value: unknown): Sort | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^(.+):(asc|desc)$/.exec(value);
  if (!match || !sortable(match[1])) return undefined;
  return { path: match[1], order: match[2] as Sort['order'] };
}
