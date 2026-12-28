/** A string, a mark, or a run of anything else but blanks: a number, true, false or null. */
const TOKENS = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s"{}[\],:]+/g;

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

/**
 * JSON text indented by two spaces a level, and otherwise as it is: the fields in their order, every digit and
 * every escape. Parsed and written again, fields called `10` and `9` would change places. Text that is not
 * JSON comes back unchanged.
 */
export function indentJson(text: string): string {
  if (!isJson(text)) return text;
  const tokens = text.match(TOKENS) ?? [];
  let out = '';
  let level = 0;
  const line = () => `\n${'  '.repeat(level)}`;
  tokens.forEach((token, i) => {
    if (token === '{' || token === '[') {
      out += token;
      level++;
      const next = tokens[i + 1];
      if (next !== '}' && next !== ']') out += line();
    } else if (token === '}' || token === ']') {
      level--;
      const before = tokens[i - 1];
      if (before !== '{' && before !== '[') out += line();
      out += token;
    } else if (token === ',') out += `,${line()}`;
    else if (token === ':') out += ': ';
    else out += token;
  });
  return out;
}
