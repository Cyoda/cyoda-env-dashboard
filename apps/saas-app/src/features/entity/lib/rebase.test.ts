import { describe, expect, it } from 'vitest';
import { parseExact } from '../../../api/exactJson';
import { changesOf, compare } from './compare';
import { formatJson, showValue, type Json } from './json';
import { exactPlace, keepRedo, mineAt, rebase, undecided } from './rebase';

const parse = (text: string) => parseExact(text) as Json;
const changes = (before: Json, after: Json) => changesOf(compare(before, after));

/** My changes from `loaded` to `mine`, rebased onto `theirs`. */
function run(loadedText: string, mineText: string, theirsText: string) {
  const loaded = parse(loadedText);
  const mine = changes(loaded, parse(mineText));
  return { mine, result: rebase(mine, loaded, parse(theirsText)) };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

describe('rebase', () => {
  it('keeps my change and theirs when they are at different paths', () => {
    const { result } = run('{"a":1,"b":1}', '{"a":2,"b":1}', '{"a":1,"b":3}');
    expect(showValue(result.data)).toBe('{"a":2,"b":3}');
    expect(result.overlapping).toEqual([]);
    expect(result.unplaced).toEqual([]);
  });

  it('keeps theirs at a path both changed, and points mine out', () => {
    const { mine, result } = run('{"a":1}', '{"a":2}', '{"a":3}');
    expect(showValue(result.data)).toBe('{"a":3}');
    expect(result.overlapping).toEqual(mine);
    expect(result.unplaced).toEqual([]);
  });

  it('takes the same change on both sides as no conflict', () => {
    const { result } = run('{"a":1,"b":1}', '{"a":2,"b":1}', '{"a":2,"b":5}');
    expect(showValue(result.data)).toBe('{"a":2,"b":5}');
    expect(result.overlapping).toEqual([]);
    expect(result.unplaced).toEqual([]);
  });

  it('cannot place my change inside a list whose number of elements they changed', () => {
    const { mine, result } = run(
      '{"legs":[{"m":"a"},{"m":"b"}],"n":1}',
      '{"legs":[{"m":"a"},{"m":"B"}],"n":2}',
      '{"legs":[{"m":"z"},{"m":"a"},{"m":"b"}],"n":1}',
    );
    expect(showValue(result.data)).toBe('{"legs":[{"m":"z"},{"m":"a"},{"m":"b"}],"n":2}');
    expect(result.unplaced).toEqual(mine.filter((c) => c.path[0] === 'legs'));
    expect(result.overlapping).toEqual([]);
  });

  it('cannot place my change inside a list whose order they changed', () => {
    const { mine, result } = run(
      '{"legs":[{"m":"a","k":1},{"m":"b","k":2}]}',
      '{"legs":[{"m":"a","k":1},{"m":"b","k":3}]}',
      '{"legs":[{"m":"b","k":2},{"m":"a","k":1}]}',
    );
    expect(showValue(result.data)).toBe('{"legs":[{"m":"b","k":2},{"m":"a","k":1}]}');
    expect(result.unplaced).toEqual(mine);
  });

  it('cannot place a list I reshaped inside a list whose elements they added before it', () => {
    const { mine, result } = run(
      '{"legs":[{"id":"A","s":[1]},{"id":"B","s":[1]}]}',
      '{"legs":[{"id":"A","s":[1]},{"id":"B","s":[1,2]}]}',
      '{"legs":[{"id":"Z","s":[9]},{"id":"A","s":[1]},{"id":"B","s":[1]}]}',
    );
    expect(showValue(result.data)).toBe('{"legs":[{"id":"Z","s":[9]},{"id":"A","s":[1]},{"id":"B","s":[1]}]}');
    expect(result.unplaced).toEqual(mine);
    expect(result.overlapping).toEqual([]);
  });

  it('cannot place, and does not throw for, a list I reshaped inside a list whose elements they removed', () => {
    const { mine, result } = run(
      '{"legs":[{"id":"A","s":[1]},{"id":"B","s":[1]}]}',
      '{"legs":[{"id":"A","s":[1]},{"id":"B","s":[1,2]}]}',
      '{"legs":[{"id":"B","s":[1]}]}',
    );
    expect(showValue(result.data)).toBe('{"legs":[{"id":"B","s":[1]}]}');
    expect(result.unplaced).toEqual(mine);
    expect(result.overlapping).toEqual([]);
  });

  it('cannot place a change two levels inside a list whose elements they added', () => {
    const { mine, result } = run(
      '{"legs":[{"o":{"x":1}},{"o":{"x":2}}]}',
      '{"legs":[{"o":{"x":1}},{"o":{"x":3}}]}',
      '{"legs":[{"o":{"x":0}},{"o":{"x":1}},{"o":{"x":2}}]}',
    );
    expect(showValue(result.data)).toBe('{"legs":[{"o":{"x":0}},{"o":{"x":1}},{"o":{"x":2}}]}');
    expect(result.unplaced).toEqual(mine);
  });

  it('places my changes inside a list they changed only inside', () => {
    const { result } = run(
      '{"legs":[{"m":"a"},{"m":"b"}]}',
      '{"legs":[{"m":"a"},{"m":"B"}]}',
      '{"legs":[{"m":"A"},{"m":"b"}]}',
    );
    expect(showValue(result.data)).toBe('{"legs":[{"m":"A"},{"m":"B"}]}');
    expect(result.overlapping).toEqual([]);
    expect(result.unplaced).toEqual([]);
  });

  it('places a list whose elements I added or removed when they did not touch it', () => {
    const { result } = run(
      '{"legs":[{"m":"a"},{"m":"b"},{"m":"c"}],"n":1}',
      '{"legs":[{"m":"x"},{"m":"a"},{"m":"c","q":1},{"m":"d"}],"n":1}',
      '{"legs":[{"m":"a"},{"m":"b"},{"m":"c"}],"n":7}',
    );
    expect(showValue(result.data)).toBe('{"legs":[{"m":"x"},{"m":"a"},{"m":"c","q":1},{"m":"d"}],"n":7}');
    expect(result.overlapping).toEqual([]);
    expect(result.unplaced).toEqual([]);
  });

  it('cannot place a list whose elements I added when they changed it too', () => {
    const { mine, result } = run('{"legs":[1,2]}', '{"legs":[1,2,3]}', '{"legs":[1,5]}');
    expect(showValue(result.data)).toBe('{"legs":[1,5]}');
    expect(result.unplaced).toEqual(mine);
  });

  it('points out my change inside an object they removed, and my removal of a field they changed', () => {
    const first = run('{"o":{"p":1}}', '{"o":{"p":2}}', '{}');
    expect(showValue(first.result.data)).toBe('{}');
    expect(first.result.overlapping).toEqual(first.mine);
    const second = run('{"o":1,"k":1}', '{"k":1}', '{"o":2,"k":1}');
    expect(showValue(second.result.data)).toBe('{"o":2,"k":1}');
    expect(second.result.overlapping).toEqual(second.mine);
  });

  it('removes and adds fields they did not touch', () => {
    const { result } = run('{"a":1,"b":1}', '{"b":1,"c":{"d":2}}', '{"a":1,"b":2}');
    expect(showValue(result.data)).toBe('{"b":2,"c":{"d":2}}');
    expect(result.overlapping).toEqual([]);
  });

  it('keeps every digit, and changes neither input', () => {
    const loaded = deepFreeze(parse('{"big":1,"o":{"x":532.50}}'));
    const mine = deepFreeze(changes(loaded, parse('{"big":12345678901234567890,"o":{"x":532.50}}')));
    const theirs = deepFreeze(parse('{"big":1,"o":{"x":532.50,"y":2}}'));
    const before = formatJson(theirs);
    const result = rebase(mine, loaded, theirs);
    expect(showValue(result.data)).toBe('{"big":12345678901234567890,"o":{"x":532.50,"y":2}}');
    expect(formatJson(theirs)).toBe(before);
  });

  it('gives theirs when I changed nothing', () => {
    const theirs = parse('{"a":2}');
    expect(rebase([], parse('{"a":1}'), theirs).data).toBe(theirs);
  });
});

describe('exactPlace', () => {
  const theirs = parseExact('{"a":1,"o":{"x":1},"l":[{"m":1}]}') as Json;
  it('places a change at a field of an object both sides have', () => {
    expect(exactPlace({ kind: 'changed', path: ['a'], before: 0, after: 2 }, theirs, theirs)).toEqual(['a']);
    expect(exactPlace({ kind: 'added', path: ['o', 'y'], after: 2 }, theirs, theirs)).toEqual(['o', 'y']);
    expect(exactPlace({ kind: 'changed', path: ['o', 'x'], beforePath: ['o', 'x'], before: 0, after: 2 }, theirs, theirs)).toEqual(['o', 'x']);
  });
  it('does not place a change with a list position, or under an object one side lacks', () => {
    expect(exactPlace({ kind: 'changed', path: ['l', 0, 'm'], before: 0, after: 2 }, theirs, theirs)).toBeUndefined();
    expect(exactPlace({ kind: 'added', path: ['p', 'y'], after: 2 }, theirs, theirs)).toBeUndefined();
    expect(exactPlace({ kind: 'added', path: ['o', 'y'], after: 2 }, theirs, { a: 1 })).toBeUndefined();
  });
});

describe('keepRedo', () => {
  it('adds what a second rebase could not place to what is left, once per path', () => {
    const first = [{ kind: 'changed' as const, path: ['a'], before: 1, after: 2 }];
    const second = [
      { kind: 'changed' as const, path: ['a'], before: 1, after: 2 },
      { kind: 'removed' as const, path: ['b'], before: 3 },
    ];
    expect(keepRedo(first, second)).toEqual([...first, second[1]]);
    expect(keepRedo([], second)).toEqual(second);
  });

  it('keeps the newest entry of a path', () => {
    const first = [{ kind: 'changed' as const, path: ['a'], before: 1, after: 2 }];
    const newer = { kind: 'changed' as const, path: ['a'], before: 1, after: 5 };
    expect(keepRedo(first, [newer])).toEqual([newer]);
  });
});

describe('mineAt and undecided', () => {
  const theirs = parseExact('{"a":1,"b":2,"o":{"x":1}}') as Json;
  const changed = { kind: 'changed' as const, path: ['a'], before: 0, after: 7 };
  const removed = { kind: 'removed' as const, path: ['b'], before: 0 };

  it('tells whether the data holds my value at a place', () => {
    expect(mineAt(changed, ['a'], theirs)).toBe(false);
    expect(mineAt(changed, ['a'], parseExact('{"a":7}') as Json)).toBe(true);
    expect(mineAt(removed, ['b'], theirs)).toBe(false);
    expect(mineAt(removed, ['b'], parseExact('{"a":1}') as Json)).toBe(true);
  });

  it('gives the overlapping changes whose value of mine the data does not hold, or that have no exact place', () => {
    const inList = { kind: 'changed' as const, path: ['l', 0], before: 0, after: 1 };
    expect(undecided([changed, removed, inList], theirs, theirs)).toEqual([changed, removed, inList]);
    const mine = parseExact('{"a":7,"o":{"x":1}}') as Json;
    expect(undecided([changed, removed], theirs, mine)).toEqual([]);
  });
});
