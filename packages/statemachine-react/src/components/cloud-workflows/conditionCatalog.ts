/**
 * Condition DSL catalog shared by the cloud workflow editor and its validator.
 *
 * Operator names follow the cloud `OperatorType` enum
 * (docs/cyoda-cloud/api/openapi-common.yml), which cyoda-go implements minus
 * the change-generation operators IS_CHANGED / IS_UNCHANGED (`cyoda help
 * predicates`). cyoda-go refuses a workflow import with `400 VALIDATION_FAILED`
 * when a criterion breaks one of the rules below, so the editor checks them
 * first in cyoda-go mode and names the place of the fault. The checks that need
 * the model, or a server setting, are left to the server.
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
/** Range operators take a two-element `[low, high]` array operand. */
export const RANGE_OPS = ['BETWEEN', 'BETWEEN_INCLUSIVE'];

/** Every operator cyoda-go accepts (`cyoda help search`, exhaustive list). */
export const CYODA_GO_OPERATORS: ReadonlySet<string> = new Set([
  ...COMPARISON_OPS, ...STRING_OPS, ...CASE_INSENSITIVE_OPS,
  ...PATTERN_OPS, ...PRESENCE_OPS, ...RANGE_OPS,
]);

export const GROUP_OPERATORS = ['AND', 'OR', 'NOT'];

/**
 * Workflow-import schema version stamped on new workflows in cyoda-go mode.
 * cyoda-go 0.9 accepts 1.1–1.5 and exports every workflow as 1.5
 * (`cyoda help workflows schema-version versions`).
 */
export const CYODA_GO_WORKFLOW_SCHEMA_VERSION = '1.5';
const CYODA_GO_SCHEMA_MAJOR = 1;
const CYODA_GO_SCHEMA_MIN_MINOR = 1;
const CYODA_GO_SCHEMA_MAX_MINOR = 5;

/** Returns an error message, or null when `version` is accepted by cyoda-go. */
export function checkCyodaGoSchemaVersion(version: string): string | null {
  const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if (!m) return `Version "${version}" must be MAJOR.MINOR, e.g. "${CYODA_GO_WORKFLOW_SCHEMA_VERSION}".`;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  if (major !== CYODA_GO_SCHEMA_MAJOR || minor < CYODA_GO_SCHEMA_MIN_MINOR || minor > CYODA_GO_SCHEMA_MAX_MINOR) {
    return `Version "${version}" is not supported by cyoda-go (supported: `
      + `${CYODA_GO_SCHEMA_MAJOR}.${CYODA_GO_SCHEMA_MIN_MINOR}–${CYODA_GO_SCHEMA_MAJOR}.${CYODA_GO_SCHEMA_MAX_MINOR}).`;
  }
  return null;
}

// jsonPath  = "$." segment ( "." segment )*
// segment   = name subscript*
// name      = 1*( ALPHA / DIGIT / "_" / "-" )
// subscript = "[" ( "*" / 1*DIGIT ) "]"     ; index must fit a signed 32-bit int
const SEGMENT = String.raw`[A-Za-z0-9_-]+(?:\[(?:\*|\d+)\])*`;
const JSON_PATH_RE = new RegExp(String.raw`^\$\.${SEGMENT}(?:\.${SEGMENT})*$`);
const INT32_MAX = 2147483647;

export function isValidJsonPath(path: string): boolean {
  if (!JSON_PATH_RE.test(path)) return false;
  for (const m of path.matchAll(/\[(\d+)\]/g)) {
    if (Number(m[1]) > INT32_MAX) return false;
  }
  return true;
}

export interface ConditionIssue {
  path: string;
  message: string;
}

/** The meta fields a `lifecycle` condition can name. */
export const LIFECYCLE_FIELDS = [
  'state', 'creationDate', 'lastUpdateTime', 'transitionForLatestSave', 'previousTransition', 'transactionId', 'id',
];

/** A clause names its operator under one of these keys, and under one only. */
export const OPERATOR_KEYS = ['operatorType', 'operator', 'operation'] as const;

/** `retryPolicy` of a callout; empty means FIXED. */
export const RETRY_POLICIES = ['NONE', 'FIXED', ''];

const isObject = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A JSON scalar; a number kept as written (exactJson.ts) is an object with a text. */
const isScalar = (v: unknown) =>
  v !== null && v !== undefined && !Array.isArray(v) && (!isObject(v) || typeof (v as any).text === 'string');

/** Issue with a callout's `responseTimeoutMs`, if any. Its upper bound is a server setting. */
export function checkResponseTimeout(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return Number.isInteger(value) && (value as number) >= 0 ? null : 'Response timeout must be a whole number of ms, 0 or more.';
}

/** Issue with a callout's `retryPolicy`, if any. */
export function checkRetryPolicy(value: unknown): string | null {
  if (value === undefined || RETRY_POLICIES.includes(value as string)) return null;
  return `Retry policy must be NONE or FIXED (got "${value}").`;
}

/**
 * Validates a criterion tree against the cyoda-go condition grammar. A
 * function condition is a callout; its optional `function.criterion` is a
 * pre-check, which holds local conditions only and is checked like the rest.
 */
export function validateCyodaGoCondition(cond: unknown, path: string): ConditionIssue[] {
  const issues: ConditionIssue[] = [];
  const add = (p: string, message: string) => issues.push({ path: p, message });

  const checkOperand = (c: Record<string, any>, op: string, p: string) => {
    if (PRESENCE_OPS.includes(op)) return;
    const v = c.value;
    if (v === undefined || v === null) add(`${p}/value`, `${op} needs a value.`);
    else if (RANGE_OPS.includes(op)) {
      if (!Array.isArray(v) || v.length !== 2 || !v.every(isScalar)) add(`${p}/value`, `${op} needs two values, from and to.`);
    } else if (!isScalar(v)) add(`${p}/value`, `${op} takes a single value.`);
  };

  /** Returns the operator, or undefined after reporting what is wrong with it. */
  const checkOperator = (c: Record<string, any>, p: string): string | undefined => {
    const keys = Object.keys(c).filter((k) => (OPERATOR_KEYS as readonly string[]).includes(k));
    if (keys.length > 1) {
      add(`${p}/${keys[1]}`, `The operator is written twice, as "${keys[0]}" and "${keys[1]}". Keep one.`);
      return undefined;
    }
    const op = keys.length === 1 ? c[keys[0]] : undefined;
    if (typeof op !== 'string' || !CYODA_GO_OPERATORS.has(op)) {
      add(`${p}/operation`, `Unknown operator "${op ?? ''}".`);
      return undefined;
    }
    return op;
  };

  const walk = (c: unknown, p: string, inPreCheck: boolean) => {
    if (!isObject(c)) {
      add(p, 'A condition must be an object with a type.');
      return;
    }
    switch (c.type) {
      case 'simple': {
        if (typeof c.jsonPath !== 'string' || !isValidJsonPath(c.jsonPath)) {
          add(`${p}/jsonPath`, `JSONPath "${c.jsonPath ?? ''}" is invalid — use "$." segments, e.g. $.amount or $.tags[*].`);
        }
        const op = checkOperator(c, p);
        if (op) checkOperand(c, op, p);
        break;
      }
      case 'lifecycle': {
        if (!LIFECYCLE_FIELDS.includes(c.field)) {
          add(`${p}/field`, `Lifecycle field must be one of ${LIFECYCLE_FIELDS.join(', ')} (got "${c.field ?? ''}").`);
        }
        const op = checkOperator(c, p);
        if (op) checkOperand(c, op, p);
        break;
      }
      case 'array': {
        const jsonPath = c.jsonPath;
        if (typeof jsonPath !== 'string' || !isValidJsonPath(jsonPath) || !jsonPath.endsWith('[*]')
          || jsonPath.slice(0, -3).includes('[*]')) {
          add(`${p}/jsonPath`, 'Array condition JSONPath must end with its only [*], e.g. $.tags[*].');
        }
        checkOperator(c, p);
        if (!Array.isArray(c.values) || !c.values.some((v: unknown) => v !== null)) {
          add(`${p}/values`, 'An array condition needs at least one value that is not null.');
        }
        break;
      }
      case 'group': {
        const children: unknown[] = Array.isArray(c.conditions) ? c.conditions : [];
        if (!GROUP_OPERATORS.includes(c.operator)) {
          add(`${p}/operator`, `Group operator must be AND, OR or NOT (got "${c.operator ?? ''}").`);
        } else if (c.operator === 'NOT' && children.length !== 1) {
          add(`${p}/conditions`, `NOT takes exactly one condition (has ${children.length}). Nest an AND/OR group to negate several.`);
        }
        children.forEach((child, i) => walk(child, `${p}/conditions/${i}`, inPreCheck));
        break;
      }
      case 'function': {
        if (inPreCheck) {
          add(p, 'A pre-check holds only simple, lifecycle, array and group conditions, no function condition.');
          break;
        }
        const f = c.function;
        if (!isObject(f)) {
          add(`${p}/function`, 'A function condition needs a function with a name.');
          break;
        }
        if (typeof f.name !== 'string' || f.name === '') add(`${p}/function/name`, 'A function condition needs a function name.');
        const retry = checkRetryPolicy(f.config?.retryPolicy);
        if (retry) add(`${p}/function/config/retryPolicy`, retry);
        const timeout = checkResponseTimeout(f.config?.responseTimeoutMs);
        if (timeout) add(`${p}/function/config/responseTimeoutMs`, timeout);
        if (f.criterion !== undefined && f.criterion !== null) walk(f.criterion, `${p}/function/criterion`, true);
        break;
      }
      default:
        add(`${p}/type`, `Unknown condition type "${c.type ?? ''}".`);
    }
  };

  if (cond !== undefined && cond !== null) walk(cond, path, false);
  return issues;
}
