import { beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { parseExact } from '../../../api/exactJson';
import { formatJson, type Json } from '../lib/json';
import { parseSimpleView } from '../../../api/schema/model';
import { visibleRows } from '../lib/rows';
import { ENTITY_DRAFT_KEY } from '../../../auth/session';
import type { Change } from '../lib/compare';
import { dropStoredDraft, editsOf, readStoredDraft, storeDraft, toLose, useDraft, type StoredDraft } from './useDraft';

const parse = (text: string) => parseExact(text) as Json;

const MODEL = parseSimpleView({
  model: {
    $: { '.n': 'INTEGER', '.s': 'STRING', '.p': '[INTEGER, STRING]', '#.o': 'OBJECT', '#.legs': 'OBJECT', '.big': 'BIG_INTEGER' },
    '$.o': { '.q': 'INTEGER', '#.r': 'OBJECT' },
    '$.o.r': { '.t': 'STRING' },
    '$.legs[*]': { '#': 'ARRAY_ELEMENT', '.m': 'STRING' },
  },
});
const LOADED = '{"big":12345678901234567890,"legs":[{"m":"a"},{"m":"b"}],"n":5,"p":7,"s":"x"}';

function setup(text = LOADED) {
  const loaded = parse(text);
  const hook = renderHook(({ data }) => useDraft(data, MODEL), { initialProps: { data: loaded } });
  act(() => hook.result.current.start());
  return { hook, loaded };
}

type Hook = ReturnType<typeof setup>['hook'];

/** The row as the tree sees it: the draft compared with the loaded version, every field the model has. */
function row(hook: Hook, id: string) {
  const d = hook.result.current;
  const rows = visibleRows({ data: d.data, model: MODEL, root: [], open: new Set(), openAll: true, showUnset: true, diff: d.diff });
  const found = rows.find((r) => r.id === id);
  if (!found) throw new Error(`no row ${id}`);
  return found;
}

const json = (hook: Hook) => formatJson(hook.result.current.data);

describe('useDraft', () => {
  it('starts with the loaded data and no changes, and is off until started', () => {
    const loaded = parse(LOADED);
    const hook = renderHook(() => useDraft(loaded, MODEL));
    expect(hook.result.current.editing).toBe(false);
    expect(hook.result.current.data).toBe(loaded);
    act(() => hook.result.current.start());
    expect(hook.result.current.editing).toBe(true);
    expect(hook.result.current.changes).toEqual([]);
    expect(hook.result.current.problems.size).toBe(0);
  });

  it('takes a valid value as typed, digit for digit', () => {
    const { hook } = setup();
    act(() => hook.result.current.tree.setText(row(hook, '$.big'), '123456789012345678901'));
    expect(json(hook)).toContain('"big": 123456789012345678901');
    expect(hook.result.current.changes).toHaveLength(1);
    expect(hook.result.current.tree.inputOf(row(hook, '$.big'))).toEqual({ text: '123456789012345678901', type: 'BIG_INTEGER' });
  });

  it('keeps "abc" in an INTEGER field as typed, with its problem, and not in the data', () => {
    const { hook } = setup();
    act(() => hook.result.current.tree.setText(row(hook, '$.n'), '6'));
    act(() => hook.result.current.tree.setText(row(hook, '$.n'), 'abc'));
    const input = hook.result.current.tree.inputOf(row(hook, '$.n'));
    expect(input.text).toBe('abc');
    expect(input.problem).toBe('INTEGER takes whole numbers from -2147483648 to 2147483647.');
    expect(hook.result.current.problems.get('$.n')).toBe(input.problem);
    // The last valid value stays.
    expect(json(hook)).toContain('"n": 6');
  });

  it('makes an emptied number a problem, neither null nor removed; an emptied string is ""', () => {
    const { hook } = setup();
    act(() => hook.result.current.tree.setText(row(hook, '$.n'), ''));
    expect(hook.result.current.problems.get('$.n')).toBe('A number is needed here.');
    expect(json(hook)).toContain('"n": 5');
    act(() => hook.result.current.tree.setText(row(hook, '$.s'), ''));
    expect(json(hook)).toContain('"s": ""');
    expect(hook.result.current.problems.has('$.s')).toBe(false);
  });

  it('saves the value as the type chosen; OBJECT and ARRAY start empty', () => {
    const { hook } = setup();
    expect(hook.result.current.tree.inputOf(row(hook, '$.p'))).toEqual({ text: '7', type: 'INTEGER' });
    act(() => hook.result.current.tree.setType(row(hook, '$.p'), 'STRING'));
    expect(json(hook)).toContain('"p": "7"');
    act(() => hook.result.current.tree.setType(row(hook, '$.o'), 'OBJECT'));
    expect(json(hook)).toContain('"o": {}');
    act(() => hook.result.current.tree.setType(row(hook, '$.legs'), 'ARRAY'));
    expect(json(hook)).toContain('"legs": []');
  });

  it('checks the text again against a newly chosen type', () => {
    const { hook } = setup('{"p":"abc"}');
    act(() => hook.result.current.tree.setType(row(hook, '$.p'), 'INTEGER'));
    expect(hook.result.current.problems.get('$.p')).toMatch(/^INTEGER takes/);
    expect(json(hook)).toContain('"p": "abc"');
  });

  it('sets null and removes fields', () => {
    const { hook } = setup();
    act(() => hook.result.current.tree.setNull(row(hook, '$.s')));
    expect(json(hook)).toContain('"s": null');
    act(() => hook.result.current.tree.remove(row(hook, '$.n')));
    expect(json(hook)).not.toContain('"n"');
    expect(hook.result.current.changes.map((c) => c.kind).sort()).toEqual(['changed', 'removed']);
  });

  it('sets a field that is not set, creating the objects above it', () => {
    const { hook } = setup();
    act(() => hook.result.current.tree.setText(row(hook, '$.o.r.t'), 'new'));
    expect(json(hook)).toContain('"t": "new"');
    // Undo takes the objects it made away again.
    act(() => hook.result.current.tree.undo(row(hook, '$.o.r.t')));
    expect(hook.result.current.changes).toEqual([]);
    expect(json(hook)).not.toContain('"o"');
  });

  it('undoes each change, an invalid value too, until nothing is changed', () => {
    const { hook, loaded } = setup();
    act(() => hook.result.current.tree.setText(row(hook, '$.s'), 'y'));
    act(() => hook.result.current.tree.setText(row(hook, '$.legs[1].m'), 'c'));
    act(() => hook.result.current.tree.remove(row(hook, '$.big')));
    act(() => hook.result.current.tree.setText(row(hook, '$.n'), 'abc'));
    expect(hook.result.current.changes).toHaveLength(3);
    for (const id of ['$.s', '$.legs[1].m', '$.big', '$.n']) act(() => hook.result.current.tree.undo(row(hook, id)));
    expect(hook.result.current.changes).toEqual([]);
    expect(hook.result.current.problems.size).toBe(0);
    expect(formatJson(hook.result.current.data)).toBe(formatJson(loaded));
    expect(hook.result.current.tree.inputOf(row(hook, '$.n'))).toEqual({ text: '5', type: 'INTEGER' });
  });

  it('keeps the version it started from when a newer one arrives while editing', () => {
    const { hook } = setup();
    act(() => hook.result.current.tree.setText(row(hook, '$.s'), 'y'));
    hook.rerender({ data: parse('{"s":"other"}') });
    expect(json(hook)).toContain('"n": 5');
    expect(hook.result.current.changes).toEqual([expect.objectContaining({ kind: 'changed', path: ['s'] })]);
  });

  it('takes whole data from elsewhere, and discard ends the edit', () => {
    const { hook, loaded } = setup();
    act(() => hook.result.current.tree.setText(row(hook, '$.n'), 'abc'));
    act(() => hook.result.current.replace(parse('{"n":9}')));
    expect(hook.result.current.problems.size).toBe(0);
    expect(json(hook)).toBe('{\n  "n": 9\n}');
    act(() => hook.result.current.discard());
    expect(hook.result.current.editing).toBe(false);
    expect(hook.result.current.data).toBe(loaded);
  });
});

describe('useDraft, the loaded data', () => {
  const freeze = (value: Json): Json => {
    if (typeof value === 'object' && value !== null) {
      for (const inner of Object.values(value)) freeze(inner as Json);
      Object.freeze(value);
    }
    return value;
  };

  it('is never changed by an edit', () => {
    const loaded = freeze(parse(LOADED));
    const hook = renderHook(() => useDraft(loaded, MODEL));
    act(() => hook.result.current.start());
    act(() => hook.result.current.tree.setText(row(hook, '$.s'), 'y'));
    act(() => hook.result.current.tree.setText(row(hook, '$.legs[0].m'), 'z'));
    act(() => hook.result.current.tree.setText(row(hook, '$.o.q'), '3'));
    act(() => hook.result.current.tree.setNull(row(hook, '$.n')));
    act(() => hook.result.current.tree.remove(row(hook, '$.p')));
    expect(formatJson(loaded)).toBe(formatJson(parse(LOADED)));
    expect(hook.result.current.loaded).toBe(loaded);
    expect(hook.result.current.changes.length).toBe(5);
  });
});

describe('useDraft, the version it started from', () => {
  it('keeps the transaction id it started from while a newer one arrives', () => {
    const loaded = parse(LOADED);
    const hook = renderHook(({ data, tx }) => useDraft(data, MODEL, tx), { initialProps: { data: loaded, tx: 'tx-1' } });
    expect(hook.result.current.loadedTx).toBe('tx-1');
    act(() => hook.result.current.start());
    hook.rerender({ data: parse('{"n":9}'), tx: 'tx-2' });
    expect(hook.result.current.loadedTx).toBe('tx-1');
    expect(hook.result.current.loaded).toBe(loaded);
  });

  it('moves onto a newer version, keeping the changes that fit and telling which do not', () => {
    const { hook } = setup();
    act(() => hook.result.current.tree.setText(row(hook, '$.s'), 'mine'));
    act(() => hook.result.current.tree.setText(row(hook, '$.n'), '6'));
    act(() => hook.result.current.tree.setType(row(hook, '$.p'), 'STRING'));
    act(() => hook.result.current.tree.setText(row(hook, '$.p'), 'abc'));
    const latest = parse('{"big":12345678901234567890,"legs":[{"m":"a"},{"m":"b"}],"n":7,"p":7,"s":"x"}');
    let rebased: ReturnType<typeof hook.result.current.rebaseOnto>;
    act(() => {
      rebased = hook.result.current.rebaseOnto({ data: latest, transactionId: 'tx-2' });
    });
    expect(rebased!.overlapping.map((c) => c.path)).toEqual([['n']]);
    expect(rebased!.unplaced).toEqual([]);
    const d = hook.result.current;
    expect(d.loaded).toBe(latest);
    expect(d.loadedTx).toBe('tx-2');
    expect(formatJson(d.data)).toContain('"s": "mine"');
    expect(formatJson(d.data)).toContain('"p": "abc"');
    expect(formatJson(d.data)).toContain('"n": 7');
    // The changes are now against the newer version.
    expect(d.changes.map((c) => c.path)).toEqual([['p'], ['s']]);
  });
});

describe('useDraft, moving onto a newer version from a callback made before', () => {
  it('moves the draft as it is now, not as it was when the callback was made', () => {
    const { hook } = setup();
    const early = hook.result.current.rebaseOnto;
    act(() => hook.result.current.tree.setText(row(hook, '$.s'), 'mine'));
    const latest = parse('{"big":12345678901234567890,"legs":[{"m":"a"},{"m":"b"}],"n":5,"p":7,"s":"x"}');
    act(() => {
      early({ data: latest, transactionId: 'tx-2' });
    });
    expect(formatJson(hook.result.current.data)).toContain('"s": "mine"');
  });
});

describe('useDraft, moving onto a version that removed an element', () => {
  it('does not throw, and gives the change it cannot place', () => {
    const { hook } = setup('{"legs":[{"m":"a","s":[1]},{"m":"b","s":[1]}]}');
    act(() => hook.result.current.replace(parse('{"legs":[{"m":"a","s":[1]},{"m":"b","s":[1,2]}]}')));
    const latest = parse('{"legs":[{"m":"b","s":[1]}]}');
    let rebased: ReturnType<typeof hook.result.current.rebaseOnto> | undefined;
    act(() => {
      rebased = hook.result.current.rebaseOnto({ data: latest, transactionId: 'tx-2' });
    });
    expect(rebased!.unplaced.map((c) => c.path)).toEqual([['legs', 1, 's', 1]]);
    expect(hook.result.current.data).toBe(latest);
    expect(hook.result.current.loadedTx).toBe('tx-2');
  });
});

describe('editsOf', () => {
  it('offers Set to null on simple values only, and Remove field never on a list element', () => {
    const { hook } = setup();
    const of = (id: string) => editsOf(row(hook, id), hook.result.current.tree);
    expect(of('$.s')).toMatchObject({ value: true, setNull: true, remove: true, undo: false });
    expect(of('$.legs')).toMatchObject({ setNull: false, remove: true });
    expect(of('$.legs[0]')).toMatchObject({ setNull: false, remove: false });
    expect(of('$.legs[0].m')).toMatchObject({ value: true, setNull: true, remove: true });
    // Not set: can be set and set to null, not removed.
    expect(of('$.o.q')).toMatchObject({ value: true, setNull: true, remove: false });
  });

  it('offers Undo on a changed row and on one with a problem', () => {
    const { hook } = setup();
    act(() => hook.result.current.tree.setText(row(hook, '$.s'), 'y'));
    act(() => hook.result.current.tree.setText(row(hook, '$.n'), 'abc'));
    expect(editsOf(row(hook, '$.s'), hook.result.current.tree).undo).toBe(true);
    expect(editsOf(row(hook, '$.n'), hook.result.current.tree).undo).toBe(true);
  });

  it('edits no field the model has only seen null in, and no value where the model has only objects', () => {
    const odd = parseSimpleView({ model: { $: { '.nul': 'NULL', '#.obj': 'OBJECT' }, '$.obj': { '.q': 'INTEGER' } } });
    const loaded = parse('{"obj":5}');
    const hook = renderHook(() => useDraft(loaded, odd));
    act(() => hook.result.current.start());
    const rows = visibleRows({ data: hook.result.current.data, model: odd, root: [], open: new Set(), openAll: true, showUnset: true });
    const of = (id: string) => editsOf(rows.find((r) => r.id === id)!, hook.result.current.tree);
    expect(of('$.nul')).toMatchObject({ value: false, setNull: true });
    expect(of('$.obj')).toMatchObject({ value: false, remove: true });
  });

  it('edits no field the model does not know, and no list element of a list without elements', () => {
    const { hook } = setup('{"legs":[],"zz":1}');
    expect(editsOf(row(hook, '$.zz'), hook.result.current.tree)).toMatchObject({ value: false, remove: true });
    expect(editsOf(row(hook, '$.legs[*].m'), hook.result.current.tree)).toMatchObject({ value: false, setNull: false });
  });
});

describe('toLose', () => {
  const change = (path: string): Change => ({ kind: 'changed', path: [path], before: 1, after: 2 });
  const none: ReadonlyMap<string, string> = new Map();

  it('is nothing without changes, problems, changes to redo or JSON text', () => {
    expect(toLose([], none, [], undefined)).toBeUndefined();
  });

  it('counts each changed or invalid field once, and each change to redo', () => {
    const problems = new Map([['$.a', 'Not a number'], ['$.c', 'Not a number']]);
    expect(toLose([change('a'), change('b')], problems, [change('b')], undefined)).toEqual({ count: 4, json: false });
  });

  it('says when there is JSON text not taken over yet', () => {
    expect(toLose([], none, [], '{')).toEqual({ count: 0, json: true });
  });

  it('counts an overlapping change whose value of mine is not in the draft, once with a change at its place', () => {
    expect(toLose([], none, [], undefined, [change('a')])).toEqual({ count: 1, json: false });
    expect(toLose([change('a'), change('b')], none, [], undefined, [change('a'), change('c')])).toEqual({ count: 3, json: false });
  });
});

describe('the edit kept for signing in again', () => {
  beforeEach(() => sessionStorage.clear());

  it('gives back exactly what was edited, invalid input included', () => {
    const loaded = parse(LOADED);
    const first = renderHook(() => useDraft(loaded, MODEL, 'tx1'));
    expect(first.result.current.kept()).toBeUndefined();
    act(() => first.result.current.start());
    act(() => first.result.current.tree.setText(row(first, '$.big'), '123456789012345678901'));
    act(() => first.result.current.tree.setText(row(first, '$.n'), 'abc'));
    const kept = first.result.current.kept()!;
    expect(kept.transactionId).toBe('tx1');

    // Another version is the latest now: the edit stays on the one it started from.
    const second = renderHook(() => useDraft(parse('{"n":9}'), MODEL, 'tx2'));
    act(() => second.result.current.restore(kept));
    const d = second.result.current;
    expect(d.editing).toBe(true);
    expect(d.loadedTx).toBe('tx1');
    expect(formatJson(d.loaded!)).toBe(formatJson(loaded));
    expect(json(second)).toContain('"big": 123456789012345678901');
    expect(d.changes).toHaveLength(1);
    expect(d.problems.get('$.n')).toBeDefined();
    expect(d.tree.inputOf(row(second, '$.n'))).toMatchObject({ text: 'abc', type: 'INTEGER' });
  });

  it('is stored in this tab with every digit and read back the same', () => {
    const data = parse('{"__proto__":{"x":1.0},"big":12345678901234567890,"f":1.50}');
    const stored: StoredDraft = {
      entityId: 'e1',
      person: 'p1',
      transactionId: 'tx1',
      base: parse('{"big":1}'),
      data,
      inputs: [{ id: '$.n', path: ['n'], text: 'abc', type: 'INTEGER', problem: 'Not a whole number' }],
      typedJson: '{"big": 12345678901234567890,',
      overlapping: [],
      unplaced: [{ kind: 'changed', path: ['legs', 0, 'm'], before: parse('1.0'), after: 'x!' }],
    };
    storeDraft(stored);
    const text = sessionStorage.getItem(ENTITY_DRAFT_KEY)!;
    expect(text).toContain('12345678901234567890');
    expect(text).toContain('1.50');
    const back = readStoredDraft()!;
    expect(back.entityId).toBe('e1');
    expect(back.person).toBe('p1');
    expect(back.transactionId).toBe('tx1');
    expect(formatJson(back.data)).toBe(formatJson(data));
    expect(Object.keys(back.data as object)).toContain('__proto__');
    expect(back.inputs).toEqual(stored.inputs);
    expect(back.typedJson).toBe(stored.typedJson);
    expect(back.unplaced[0].path).toEqual(['legs', 0, 'm']);
    expect(formatJson(back.unplaced[0].before!)).toBe('1.0');
    expect(back.overlapping).toEqual([]);
  });

  it('drops what it cannot read', () => {
    sessionStorage.setItem(ENTITY_DRAFT_KEY, '{"entityId":5}');
    expect(readStoredDraft()).toBeUndefined();
    expect(sessionStorage.getItem(ENTITY_DRAFT_KEY)).toBeNull();
    sessionStorage.setItem(ENTITY_DRAFT_KEY, 'not json');
    expect(readStoredDraft()).toBeUndefined();
    expect(sessionStorage.getItem(ENTITY_DRAFT_KEY)).toBeNull();
  });

  it('is dropped for its own entity only', () => {
    storeDraft({ entityId: 'e1', person: 'p1', base: {}, data: {}, inputs: [], overlapping: [], unplaced: [] });
    dropStoredDraft('e2');
    expect(readStoredDraft()?.entityId).toBe('e1');
    dropStoredDraft('e1');
    expect(sessionStorage.getItem(ENTITY_DRAFT_KEY)).toBeNull();
  });
});
