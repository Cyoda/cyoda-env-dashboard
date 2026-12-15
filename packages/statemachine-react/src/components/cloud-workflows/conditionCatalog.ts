/**
 * Condition operators offered by the cloud workflow editor.
 *
 * Operator names follow the cloud `OperatorType` enum
 * (docs/cyoda-cloud/api/openapi-common.yml).
 */

export const COMPARISON_OPS = [
  'EQUALS', 'NOT_EQUAL', 'GREATER_THAN', 'GREATER_OR_EQUAL', 'LESS_THAN', 'LESS_OR_EQUAL',
];
export const STRING_OPS = [
  'CONTAINS', 'NOT_CONTAINS', 'STARTS_WITH', 'NOT_STARTS_WITH', 'ENDS_WITH', 'NOT_ENDS_WITH',
];
export const CASE_INSENSITIVE_OPS = [
  'IEQUALS', 'INOT_EQUAL', 'ICONTAINS', 'INOT_CONTAINS',
  'ISTARTS_WITH', 'INOT_STARTS_WITH', 'IENDS_WITH', 'INOT_ENDS_WITH',
];
export const PATTERN_OPS = ['LIKE', 'MATCHES_PATTERN'];
export const PRESENCE_OPS = ['IS_NULL', 'NOT_NULL'];
