import { describe, expect, it } from 'vitest';
import { ExactNumber } from '../../../api/exactJson';
import { readPicks, writePicks, type Picks } from './picks';

const BIG = '12345678901234567890';
const PICKS: Picks = {
  ticked: [
    { pick: { path: ['amount'], value: new ExactNumber(BIG), fromVersion: 2, list: 'any' }, tx: 'b' },
    { pick: { path: ['legs', 1, 'from'], value: 'JFK', fromVersion: 1, list: 'position' }, tx: 'a' },
    { pick: { path: ['note'], value: null, fromVersion: 0, list: 'any' } },
  ],
  state: 'SENT',
};

describe('the picks in the history entry', () => {
  it('come back from a structured clone of the entry, every digit kept', () => {
    const entry = structuredClone({ picks: writePicks(PICKS), from: { find: 'x' } });
    const back = readPicks(entry)!;
    expect(JSON.stringify(back)).toBe(JSON.stringify(PICKS));
    expect(back.ticked[0].pick.value).toBeInstanceOf(ExactNumber);
    expect(String(back.ticked[0].pick.value)).toBe(BIG);
    expect(back.state).toBe('SENT');
  });

  it('come back without a state', () => {
    expect(readPicks({ picks: writePicks({ ticked: PICKS.ticked }) })?.state).toBeUndefined();
  });

  it.each([
    ['no state', undefined],
    ['no picks', { from: {} }],
    ['not text', { picks: { ticked: [] } }],
    ['not JSON', { picks: '{"ticked":' }],
    ['no list of picks', { picks: '{"ticked":{}}' }],
    ['a pick without a path', { picks: '{"ticked":[{"pick":{"value":1,"fromVersion":1,"list":"any"}}]}' }],
    ['a path of objects', { picks: '{"ticked":[{"pick":{"path":[{}],"value":1,"fromVersion":1,"list":"any"}}]}' }],
    ['an object as the value', { picks: '{"ticked":[{"pick":{"path":["a"],"value":{},"fromVersion":1,"list":"any"}}]}' }],
    ['no value', { picks: '{"ticked":[{"pick":{"path":["a"],"fromVersion":1,"list":"any"}}]}' }],
    ['another kind of list', { picks: '{"ticked":[{"pick":{"path":["a"],"value":1,"fromVersion":1,"list":"all"}}]}' }],
    ['a version that is no number', { picks: '{"ticked":[{"pick":{"path":["a"],"value":1,"fromVersion":"1","list":"any"}}]}' }],
    ['a transaction that is no text', { picks: '{"ticked":[{"pick":{"path":["a"],"value":1,"fromVersion":1,"list":"any"},"tx":1}]}' }],
    ['a state that is no text', { picks: '{"ticked":[],"state":1}' }],
  ])('are none with %s', (_, entry) => {
    expect(readPicks(entry)).toBeUndefined();
  });
});
