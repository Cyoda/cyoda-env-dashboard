import { hasOwn, kindOf, type Json } from './json';

export type Path = readonly (string | number)[];

const NAME = /^[A-Za-z0-9_-]+$/;

/** `$` for the root, `.name` for plain names, `["any name"]` for the others, `[n]` for list positions. */
export function formatPath(path: Path): string {
  let text = '$';
  for (const step of path) {
    if (typeof step === 'number') text += `[${step}]`;
    else if (NAME.test(step)) text += `.${step}`;
    else text += `[${JSON.stringify(step)}]`;
  }
  return text;
}

/** The inverse of `formatPath`; undefined for text it cannot read. */
export function parsePath(text: string): Path | undefined {
  if (!text.startsWith('$')) return undefined;
  const steps: (string | number)[] = [];
  let i = 1;
  while (i < text.length) {
    if (text[i] === '.') {
      const match = /^[A-Za-z0-9_-]+/.exec(text.slice(i + 1));
      if (!match) return undefined;
      steps.push(match[0]);
      i += 1 + match[0].length;
    } else if (text[i] === '[') {
      if (text[i + 1] === '"') {
        const literal = /^"(?:[^"\\]|\\.)*"/.exec(text.slice(i + 1));
        if (!literal || text[i + 1 + literal[0].length] !== ']') return undefined;
        try {
          const name: unknown = JSON.parse(literal[0]);
          if (typeof name !== 'string') return undefined;
          steps.push(name);
        } catch {
          return undefined;
        }
        i += literal[0].length + 2;
      } else {
        const match = /^\[(0|[1-9][0-9]*)\]/.exec(text.slice(i));
        if (!match) return undefined;
        const n = Number(match[1]);
        if (!Number.isSafeInteger(n)) return undefined;
        steps.push(n);
        i += match[0].length;
      }
    } else {
      return undefined;
    }
  }
  return steps;
}

/** The value at a path, or undefined. Only own fields are read. */
export function getAt(value: Json, path: Path): Json | undefined {
  let current: Json = value;
  for (const step of path) {
    const kind = kindOf(current);
    if (typeof step === 'number') {
      if (kind !== 'list' || !Number.isInteger(step) || step < 0 || step >= (current as Json[]).length) return undefined;
      current = (current as Json[])[step];
    } else {
      if (kind !== 'object' || !hasOwn(current as object, step)) return undefined;
      current = (current as { [field: string]: Json })[step];
    }
  }
  return current;
}

/** True when `parent` is a start of `path`, also when they are equal. */
export function isInside(path: Path, parent: Path): boolean {
  return parent.length <= path.length && parent.every((step, i) => step === path[i]);
}

/**
 * The path as cyoda-go searches write it. `any` turns every list position
 * into `[*]`. Undefined when cyoda-go cannot search it: the root alone, or a
 * name with other characters than A-Z a-z 0-9 _ -.
 */
export function searchPath(path: Path, list: 'any' | 'position'): string | undefined {
  if (path.length === 0) return undefined;
  let text = '$';
  for (const step of path) {
    if (typeof step === 'number') text += list === 'any' ? '[*]' : `[${step}]`;
    else if (NAME.test(step)) text += `.${step}`;
    else return undefined;
  }
  return text;
}
