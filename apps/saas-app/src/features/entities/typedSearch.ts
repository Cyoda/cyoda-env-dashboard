import { allOf, type FindRequest, type GroupCondition } from '../../api/instances/findRequest';
import type { QueryCondition } from '../../api/workflows/workflowDocTypes';

type Conditions = FindRequest['conditions'];

/** The chip of what was typed in the Advanced drawer. */
export const ADVANCED = 'Advanced search';

/** A group in which all must hold, with nothing else in it: its conditions can stand beside others. */
function isAllOf(condition: QueryCondition): condition is GroupCondition {
  const { type, operator, conditions, ...rest } = condition as Partial<GroupCondition>;
  return type === 'group' && operator === 'AND' && Array.isArray(conditions) && Object.keys(rest).length === 0;
}

/** The search in force as the Advanced drawer shows it: all of its conditions; undefined when it has none. */
export function wholeSearch(conditions: Conditions): QueryCondition | undefined {
  if (conditions.length === 0) return undefined;
  if (conditions.length === 1 && conditions[0].text === ADVANCED) return conditions[0].condition;
  return allOf(
    conditions.flatMap(({ text, condition }) => (text === ADVANCED && isAllOf(condition) ? condition.conditions : [condition])),
  );
}

/**
 * The conditions once the search in the drawer takes the place of those before. A condition that is still
 * there keeps its chip; everything else is one chip, the last.
 */
export function afterTyping(typed: QueryCondition, before: Conditions): Conditions {
  // Compared as text: it has every digit of a number.
  const left = isAllOf(typed) ? [...typed.conditions] : [typed];
  const kept = before.filter(({ text, condition }) => {
    if (text === ADVANCED) return false;
    const written = JSON.stringify(condition);
    const at = left.findIndex((c) => JSON.stringify(c) === written);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  });
  if (kept.length === 0) return [{ text: ADVANCED, condition: typed }];
  if (left.length === 0) return kept;
  return [...kept, { text: ADVANCED, condition: left.length === 1 ? left[0] : allOf(left) }];
}
