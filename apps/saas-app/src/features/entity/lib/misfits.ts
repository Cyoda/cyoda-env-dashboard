import type { Path } from '../../../api/schema/path';

/** The misfits cyoda-go names, each at its path, and what could not be placed, as cyoda-go wrote it. */
export interface Misfits {
  placed: { path: Path; message: string }[];
  rest?: string;
}

const LEAD = /^Validation failed:\s*/;
const FIRST = /^(?:([A-Za-z0-9_-]+)|\[(0|[1-9][0-9]*)\])/;
const NEXT = /^(?:\.([A-Za-z0-9_-]+)|\[(0|[1-9][0-9]*)\])/;

/**
 * A path as cyoda-go writes it in its messages: names joined by dots, list
 * positions in brackets (`legs[0].m`), with or without a leading `$.`.
 * Undefined for anything else.
 */
export function parseFieldPath(text: string): Path | undefined {
  let rest = text.startsWith('$.') ? text.slice(2) : text.startsWith('$[') ? text.slice(1) : text;
  const steps: (string | number)[] = [];
  while (rest !== '') {
    const match = (steps.length === 0 ? FIRST : NEXT).exec(rest);
    if (!match) return undefined;
    if (match[1] !== undefined) {
      steps.push(match[1]);
    } else {
      const n = Number(match[2]);
      if (!Number.isSafeInteger(n)) return undefined;
      steps.push(n);
    }
    rest = rest.slice(match[0].length);
  }
  return steps.length > 0 ? steps : undefined;
}

/**
 * Reads cyoda-go's text about data that does not fit the model, as validate
 * and a refused save give it: "Validation failed: " and then `path: message`
 * parts separated by "; ".
 */
export function parseMisfits(message: string): Misfits {
  const text = message.trim();
  if (text === '') return { placed: [] };
  const placed: Misfits['placed'] = [];
  const rest: string[] = [];
  for (const part of text.replace(LEAD, '').split('; ')) {
    // A name holds no ": ", so the first one ends the path.
    const colon = part.indexOf(': ');
    const path = colon > 0 ? parseFieldPath(part.slice(0, colon)) : undefined;
    if (path !== undefined && part.length > colon + 2) placed.push({ path, message: part.slice(colon + 2) });
    else rest.push(part);
  }
  // A text that names no misfit stays whole, lead-in included.
  if (placed.length === 0) return { placed, rest: text };
  return rest.length === 0 ? { placed } : { placed, rest: rest.join('; ') };
}
