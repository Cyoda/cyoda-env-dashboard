import { describe, expect, it } from 'vitest';
import { draftOf, readAskedField, writeAskedField, type AskedField } from './askedField';

const field = (...types: string[]): AskedField => ({ path: '$.n', types });
const filled = ({ text, at }: { text: string; at: number }, value: string) =>
  (JSON.parse(text.slice(0, at) + value + text.slice(at)) as { conditions: { value: unknown }[] }).conditions[0].value;

describe('draftOf', () => {
  it('is a search for the field that lacks its value', () => {
    const { text, at } = draftOf(field('INTEGER'));
    expect(text).toBe(
      [
        '{',
        '  "type": "group",',
        '  "operator": "AND",',
        '  "conditions": [',
        '    {',
        '      "type": "simple",',
        '      "jsonPath": "$.n",',
        '      "operatorType": "EQUALS",',
        '      "value": ',
        '    }',
        '  ]',
        '}',
      ].join('\n'),
    );
    expect(text.slice(0, at).endsWith('"value": ')).toBe(true);
    expect(text[at]).toBe('\n');
  });

  it.each(['INTEGER', 'LONG', 'BIG_INTEGER', 'UNBOUND_INTEGER', 'DOUBLE', 'BIG_DECIMAL', 'UNBOUND_DECIMAL'])('takes a number for %s', (type) => {
    expect(filled(draftOf(field(type)), '5')).toBe(5);
  });

  it('takes true and false, and a number where both are declared', () => {
    expect(filled(draftOf(field('BOOLEAN')), 'true')).toBe(true);
    expect(filled(draftOf(field('INTEGER', 'BOOLEAN')), '5')).toBe(5);
  });

  it.each([[['STRING']], [['INTEGER', 'STRING']], [['LOCAL_DATE']], [['SOMETHING_NEW']]])('takes a text for %j', (types) => {
    expect(filled(draftOf(field(...types)), 'x')).toBe('x');
  });
});

describe('the field in the history state', () => {
  it('is read back', () => {
    const asked = { path: '$.legs[*].m', types: ['STRING'] };
    expect(readAskedField(structuredClone(writeAskedField(asked)))).toEqual(asked);
  });

  it.each([null, undefined, 'x', {}, { ask: 'x' }, { ask: null }, { ask: { path: 1, types: [] } }, { ask: { path: '$.a' } }, { ask: { path: '$.a', types: [1] } }])(
    'is nothing for %j',
    (state) => {
      expect(readAskedField(state)).toBeUndefined();
    },
  );
});
