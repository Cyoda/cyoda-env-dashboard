import type { Row } from '../lib/rows';

/** Every row has this height, so the virtualiser never measures. */
export const ROW_HEIGHT = 30;

/** 18 px a level up to depth 6, then 8 px. */
export function indentOf(depth: number): number {
  return Math.min(depth, 6) * 18 + Math.max(0, depth - 6) * 8;
}

/** The name column until it is dragged: wider for deeper data, at most 560 px. */
export function nameWidth(rows: Row[]): number {
  let deepest = 0;
  for (const row of rows) if (row.depth > deepest) deepest = row.depth;
  return Math.min(560, 220 + 18 * deepest);
}

/** The row that stands for every element of a list without elements. */
export function isEachElement(row: Row): boolean {
  return row.id.endsWith('[*]');
}
