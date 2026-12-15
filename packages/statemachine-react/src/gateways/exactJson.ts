/**
 * cyoda-go hands back the numbers of a workflow as they were written: 1.0
 * stays 1.0 and 12345678901234567890 keeps all its digits. A JavaScript
 * number would turn them into 1 and 12345678901234567000, so the workflow
 * shown would not be the one stored, and activating, copying or deleting a
 * workflow, which sends the others back, would change criteria nobody touched.
 *
 * Such a number is kept as its text and written back unchanged. This needs
 * `JSON.rawJSON` and the source text in `JSON.parse`'s reviver; a browser
 * without them gets plain numbers.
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

export function parseKeepingNumbers(text: string): unknown {
  try {
    if (typeof json.rawJSON !== 'function') return JSON.parse(text);
    return json.parse(text, (_key, value, context) =>
      typeof value === 'number' && context?.source !== undefined && JSON.stringify(value) !== context.source
        ? new ExactNumber(context.source)
        : value,
    );
  } catch {
    return text;
  }
}
