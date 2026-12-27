/** For tests only: a model as cyoda-go 0.9.1 answers for SIMPLE_VIEW, on one line, with fields of every kind. */
export function simpleView(model: object, more: { currentState?: string; uniqueKeys?: object[] } = {}): string {
  return JSON.stringify({ currentState: 'LOCKED', model, ...more });
}

export const MODEL = simpleView(
  {
    $: {
      '#.eo': 'OBJECT',
      '#.legs': 'OBJECT',
      '#.mix': 'OBJECT',
      '#.o': 'OBJECT',
      '.10': 'INTEGER',
      '.9': 'INTEGER',
      '.deep[*][*]': 'INTEGER',
      '.em[*]': 'NULL',
      '.mix[*]': 'INTEGER',
      '.n': '[INTEGER, STRING]',
      '.nul': 'NULL',
      '.o': 'INTEGER',
      '.x': 'INTEGER',
      '.x[*]': 'INTEGER',
    },
    '$.eo': {},
    '$.legs[*]': { '#': 'ARRAY_ELEMENT', '.m': 'STRING' },
    '$.mix[*]': { '#': 'ARRAY_ELEMENT', '.a': 'INTEGER' },
    '$.o': { '.q': 'INTEGER' },
  },
  {
    uniqueKeys: [
      { id: 'by-n', fields: ['$.n'] },
      { id: 'by-n-q', fields: ['$.n', '$.o.q'] },
    ],
  },
);
