import { describe, expect, it } from 'vitest';
import { indentJson } from './indentJson';

describe('indentJson', () => {
  const same = (text: string) => expect(indentJson(text)).toBe(JSON.stringify(JSON.parse(text), null, 2));

  it('indents as JSON.stringify does', () => {
    same('{"a":[1,{"b":null}],"c":{},"d":[],"e":"x"}');
    same(' [ true , "a" ] ');
    same('{ "a" : { } , "b" : [\n] }');
    same('3');
  });

  it('keeps order, digits and texts as sent', () => {
    expect(indentJson('{"b":1.0,"10":12345678901234567890,"9":1e3}')).toBe(
      '{\n  "b": 1.0,\n  "10": 12345678901234567890,\n  "9": 1e3\n}',
    );
    expect(indentJson('{"a\\"{,":"\\u00e9 : [x]"}')).toBe('{\n  "a\\"{,": "\\u00e9 : [x]"\n}');
  });

  it('leaves what is not JSON alone', () => {
    for (const text of ['', '<html>', '{"a":', '{"a":1}}']) expect(indentJson(text)).toBe(text);
  });
});
