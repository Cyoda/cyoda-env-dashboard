/**
 * cyoda-go hands back the numbers of a workflow as they were written: 1.0
 * stays 1.0 and 12345678901234567890 keeps all its digits. A JavaScript
 * number would turn them into 1 and 12345678901234567000, so the workflow
 * shown would not be the one stored, and activating, copying or deleting a
 * workflow, which sends the others back, would change criteria nobody touched.
 * The same holds for the data of an entity.
 *
 * Such a number is kept as its text and written back unchanged. This needs
 * `JSON.rawJSON` and the source text in `JSON.parse`'s reviver; a browser
 * without them gets plain numbers (`keepsNumbers()` tells), and must not save.
 */

interface JsonWithRawText {
  rawJSON(text: string): unknown;
  parse(text: string, reviver: (key: string, value: unknown, context?: { source?: string }) => unknown): unknown;
}

const json = JSON as unknown as JsonWithRawText;

export class ExactNumber {
  constructor(readonly text: string) {}

  toJSON(): unknown {
    return json.rawJSON(this.text);
  }

  toString(): string {
    return this.text;
  }
}

/** A JSON value as read with every digit kept: a number may be an ExactNumber. */
export type Json = null | boolean | string | number | ExactNumber | Json[] | { [field: string]: Json };

export function parseKeepingNumbers(text: string): unknown {
  try {
    return parseExact(text);
  } catch {
    return text;
  }
}

/** Whether this browser can keep long numbers exact. Found out once. */
const canKeepNumbers = (() => {
  try {
    if (typeof json.rawJSON !== 'function') return false;
    let seen = false;
    json.parse('[1]', (_key, value, context) => {
      if (context?.source !== undefined) seen = true;
      return value;
    });
    return seen;
  } catch {
    return false;
  }
})();

export function keepsNumbers(): boolean {
  return canKeepNumbers;
}

/** Like `parseKeepingNumbers`, but text that is not JSON throws a `SyntaxError`. */
export function parseExact(text: string): unknown {
  if (!canKeepNumbers) return JSON.parse(text);
  return json.parse(text, (_key, value, context) =>
    typeof value === 'number' && context?.source !== undefined && JSON.stringify(value) !== context.source
      ? new ExactNumber(context.source)
      : value,
  );
}

/** A JSON string, or a number: what JSON text holds outside strings that has digits. */
const STRINGS_AND_NUMBERS = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/**
 * Whether JSON text has a number that a plain JavaScript number would write otherwise: 12345678901234567890,
 * 532.50 or 1.0. These are the numbers that only a browser that `keepsNumbers()` sends as written.
 */
export function changesNumbers(text: string): boolean {
  for (const [token] of text.matchAll(STRINGS_AND_NUMBERS)) {
    if (!token.startsWith('"') && JSON.stringify(Number(token)) !== token) return true;
  }
  return false;
}

/** Axios config fragment: an answer is read with its numbers as cyoda-go wrote them. */
export const exactResponse = {
  transformResponse: (text: unknown): unknown => (typeof text === 'string' ? parseKeepingNumbers(text) : text),
};
