import { ExactNumber, type Json } from '../../api/exactJson';

/** A step of a search path: a field, a list position, or every element (`[*]`). */
type Step = { field: string } | { at: number } | { every: true };

/** `$.legs[*].mode` as steps; undefined for text it cannot read. Search paths have plain names only. */
function stepsOf(path: string): Step[] | undefined {
  if (!path.startsWith('$')) return undefined;
  const steps: Step[] = [];
  const step = /\.([A-Za-z0-9_-]+)|\[\*\]|\[(0|[1-9][0-9]*)\]/y;
  step.lastIndex = 1;
  while (step.lastIndex < path.length) {
    const match = step.exec(path);
    if (!match) return undefined;
    if (match[1] !== undefined) steps.push({ field: match[1] });
    else if (match[2] !== undefined) steps.push({ at: Number(match[2]) });
    else steps.push({ every: true });
  }
  return steps;
}

const isObject = (value: Json | undefined): value is { [field: string]: Json } =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof ExactNumber);

/** The values at a path; `[*]` gives one for each element. A value that is not there is undefined. */
function valuesAt(data: Json, steps: Step[]): (Json | undefined)[] {
  let values: (Json | undefined)[] = [data];
  for (const step of steps) {
    values = values.flatMap((value): (Json | undefined)[] => {
      if ('field' in step) {
        return isObject(value) && Object.prototype.hasOwnProperty.call(value, step.field) ? [value[step.field]] : [undefined];
      }
      if (!Array.isArray(value)) return [undefined];
      if ('at' in step) return [step.at < value.length ? value[step.at] : undefined];
      return value;
    });
  }
  return values;
}

/**
 * A field of an entity as a cell shows it: JSON, numbers digit for digit, `null` as null, "not set" where
 * it is missing. A path through a list gives the value of every element, joined with ", ".
 */
export function cellText(data: Json | undefined, path: string): string {
  const steps = stepsOf(path);
  if (data === undefined || steps === undefined) return 'not set';
  const values = valuesAt(data, steps);
  if (values.every((value) => value === undefined)) return 'not set';
  return values.map((value) => (value === undefined ? 'not set' : JSON.stringify(value))).join(', ');
}

/** The header of a column: the path without `$.`. */
export function columnTitle(path: string): string {
  return path.startsWith('$.') ? path.slice(2) : path;
}
