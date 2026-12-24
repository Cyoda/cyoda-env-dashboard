// The parser alone: the editor's language support would bring the editor into the page that reads.
import { parser } from '@lezer/json';
import { parseExact, type Json } from './exactJson';

export type JsonRead = { value: Json } | { line: number; message: string };

const OBJECT_ONLY = 'An entity is a JSON object.';
const TOO_EARLY = 'The JSON ends too early. A closing bracket or a value is missing.';

/** The number of the line (from 1) that holds a position. */
function lineOf(text: string, at: number): number {
  let line = 1;
  for (let i = 0; i < at && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

/** JSON's own white space: a no-break space or another is not, and is reported where it is. */
const isJsonSpace = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r';

/** The first position at or after `from` that is not JSON white space, or -1. */
function nextToken(text: string, from: number): number {
  for (let i = from; i < text.length; i++) if (!isJsonSpace(text[i])) return i;
  return -1;
}

/**
 * Reads the text of an entity. Reports the first syntax error, then a name
 * used twice in one object, then a top level that is not an object, each with
 * its line (from 1). The value keeps every digit of its numbers.
 */
export function readJson(text: string): JsonRead {
  const tree = parser.parse(text);

  let errorAt: number | undefined;
  const repeated: { line: number; message: string }[] = [];
  tree.iterate({
    enter(node) {
      if (errorAt !== undefined) return false;
      if (node.type.isError) {
        errorAt = node.from;
        return false;
      }
      if (node.name === 'Object') {
        const seen = new Set<string>();
        for (let child = node.node.firstChild; child; child = child.nextSibling) {
          if (child.name !== 'Property') continue;
          const nameNode = child.getChild('PropertyName');
          if (!nameNode) continue;
          let name: string;
          try {
            name = JSON.parse(text.slice(nameNode.from, nameNode.to)) as string;
          } catch {
            continue;
          }
          if (seen.has(name)) repeated.push({ line: lineOf(text, nameNode.from), message: `${name} is there twice in this object` });
          else seen.add(name);
        }
      }
      return undefined;
    },
  });

  if (errorAt !== undefined) {
    const at = nextToken(text, errorAt);
    if (at < 0) return { line: lineOf(text, text.length), message: TOO_EARLY };
    const column = at - (text.lastIndexOf('\n', at - 1) + 1) + 1;
    const found = text[at];
    return {
      line: lineOf(text, at),
      message: `Unexpected ${/\s/.test(found) ? 'space' : found} here (column ${column}). Check for a missing comma, quote or bracket just before it.`,
    };
  }
  if (repeated.length > 0) {
    // Inner objects are entered after their parents: report the one that comes first in the text.
    return repeated.reduce((a, b) => (b.line < a.line ? b : a));
  }
  const top = nextToken(text, 0);
  if (top < 0) return { line: 1, message: TOO_EARLY };
  if (text[top] !== '{') return { line: lineOf(text, top), message: OBJECT_ONLY };
  try {
    return { value: parseExact(text) as Json };
  } catch (error) {
    return { line: 1, message: error instanceof Error ? error.message : 'This is not JSON.' };
  }
}
