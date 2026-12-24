import { describe, it, expect } from 'vitest';
import { changesNumbers, ExactNumber, exactResponse, keepsNumbers, parseExact, parseKeepingNumbers } from './exactJson';

describe('parseKeepingNumbers', () => {
  it('gives back the same text for numbers a JavaScript number would change', () => {
    const text = '{"a":1.0,"b":12345678901234567890,"c":[0.10,-0,1e21],"d":1.5,"e":7,"f":"1.0"}';
    expect(JSON.stringify(parseKeepingNumbers(text))).toBe(text);
  });

  it('keeps plain numbers as numbers', () => {
    const doc = parseKeepingNumbers('{"n":30,"x":2.5}') as Record<string, unknown>;
    expect(doc).toEqual({ n: 30, x: 2.5 });
  });

  it('shows a kept number as written', () => {
    const doc = parseKeepingNumbers('{"n":1.0}') as { n: ExactNumber };
    expect(doc.n).toBeInstanceOf(ExactNumber);
    expect(String(doc.n)).toBe('1.0');
  });

  it('gives back text that is not JSON as it is', () => {
    expect(parseKeepingNumbers('')).toBe('');
    expect(parseKeepingNumbers('not json')).toBe('not json');
  });
});

describe('parseExact', () => {
  it('refuses what is not JSON', () => {
    expect(() => parseExact('{"a":')).toThrow(SyntaxError);
  });

  it('keeps digits', () => {
    const text = '{"big":12345678901234567890,"price":532.50}';
    expect(JSON.stringify(parseExact(text))).toBe(text);
  });
});

describe('exactResponse', () => {
  it('reads an answer with its digits and leaves other bodies alone', () => {
    const text = '{"big":12345678901234567890}';
    expect(JSON.stringify(exactResponse.transformResponse(text))).toBe(text);
    const body = { a: 1 };
    expect(exactResponse.transformResponse(body)).toBe(body);
  });
});

describe('keepsNumbers', () => {
  it('is true where the browser can keep long numbers', () => {
    expect(keepsNumbers()).toBe(typeof (JSON as any).rawJSON === 'function');
  });
});

describe('changesNumbers', () => {
  it('finds a number that a JavaScript number would write otherwise', () => {
    for (const text of ['{"v":12345678901234567890}', '[532.50]', '{"a":{"b":[1, 1.0]}}', '-0', '{"x":1e21}']) {
      expect(changesNumbers(text), text).toBe(true);
    }
  });

  it('leaves numbers that stay as written, and digits inside strings', () => {
    for (const text of ['{"v":7,"w":-2.5,"x":0}', '{"v":"12345678901234567890"}', '{"v":"a \\" 1.0"}', '[true,null,"x"]']) {
      expect(changesNumbers(text), text).toBe(false);
    }
  });
});
