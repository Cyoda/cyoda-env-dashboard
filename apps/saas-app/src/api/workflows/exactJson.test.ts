import { describe, it, expect } from 'vitest';
import { ExactNumber, parseKeepingNumbers } from './exactJson';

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
