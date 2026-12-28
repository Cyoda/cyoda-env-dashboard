import { useCallback, useMemo, useRef, useState } from 'react';
import { parseExact } from '../../../api/exactJson';
import { ENTITY_DRAFT_KEY } from '../../../auth/session';
import { changesOf, compare, type Change, type DiffNode } from '../lib/compare';
import { getAt, kindOf, showValue, type Json } from '../lib/json';
import { emptyOf, removeAt, setAt } from '../lib/draft';
import { choices, type Model } from '../../../api/schema/model';
import { formatPath, isInside, type Path } from '../../../api/schema/path';
import { rebase, type Rebased } from '../lib/rebase';
import type { Row } from '../lib/rows';
import { checkInput, typeOf } from '../lib/typeCheck';

/** What the tree and the side panel change through. Each call takes the row as last drawn. */
export interface TreeEditor {
  inputOf(row: Row): { text: string; type: string; problem?: string };
  setText(row: Row, text: string): void;
  setType(row: Row, type: string): void;
  setNull(row: Row): void;
  remove(row: Row): void;
  undo(row: Row): void;
}

export interface Draft {
  editing: boolean;
  start(): void;
  discard(): void;
  /** The draft while editing, else the loaded data. */
  data: Json;
  changes: Change[];
  /** The problem of each input that was not taken over, by row id. */
  problems: ReadonlyMap<string, string>;
  tree: TreeEditor;
  /** From the JSON editor, or a rebase. Drops every input not taken over. */
  replace(data: Json): void;
  /** The version the edit started from; it stays while a newer one arrives. */
  loaded: Json | undefined;
  /** The transaction id of `loaded`: a save sends it as If-Match. */
  loadedTx?: string;
  /**
   * Moves the edit onto a newer version: it becomes `loaded`, and the changes
   * that can be placed are kept on it. Drops every input not taken over.
   * Gives what could not be placed; not editing, it does nothing.
   */
  rebaseOnto(latest: { data: Json; transactionId: string }): Rebased;
  /** `compare(loaded, data)` while editing. */
  diff?: DiffNode;
  /** All of the edit, to restore it exactly; nothing when not editing. */
  kept(): KeptEdit | undefined;
  /** Goes on with an edit kept before, on the version it started from. */
  restore(kept: KeptEdit): void;
}

/** What was typed in one row, kept as typed. */
interface Input {
  path: Path;
  text: string;
  type: string;
  problem?: string;
}

/** What was typed in one row, and the row's id. */
export interface KeptInput extends Input {
  id: string;
}

/** An edit as it is: the version it started from, the draft, and every input, valid or not. */
export interface KeptEdit {
  base: Json;
  /** The transaction id of `base`. */
  transactionId?: string;
  data: Json;
  inputs: KeptInput[];
}

interface State {
  base: Json;
  tx?: string;
  draft: Json;
  inputs: ReadonlyMap<string, Input>;
}

const NO_INPUTS: ReadonlyMap<string, Input> = new Map();
const NO_PROBLEMS: ReadonlyMap<string, string> = new Map();
const NO_CHANGES: Change[] = [];

const isContainer = (type: string) => type === 'OBJECT' || type === 'ARRAY';

/** The inputs without those at or below a path. */
function dropAt(inputs: ReadonlyMap<string, Input>, path: Path): ReadonlyMap<string, Input> {
  let out: Map<string, Input> | undefined;
  for (const [id, input] of inputs) {
    if (input.path.length >= path.length && isInside(input.path, path)) {
      out ??= new Map(inputs);
      out.delete(id);
    }
  }
  return out ?? inputs;
}

function withInput(inputs: ReadonlyMap<string, Input>, id: string, input: Input): ReadonlyMap<string, Input> {
  const out = new Map(inputs);
  out.set(id, input);
  return out;
}

/** The input of a row nothing was typed in: its value as text, and the type the value has. */
function inputIn(state: State | undefined, row: Row): { text: string; type: string; problem?: string } {
  const typed = state?.inputs.get(row.id);
  if (typed) return typed.problem === undefined ? { text: typed.text, type: typed.type } : { text: typed.text, type: typed.type, problem: typed.problem };
  const value = row.value;
  const declared = row.node ? choices(row.node) : [];
  const kind = value === undefined ? undefined : kindOf(value);
  let type = value !== undefined && row.node ? typeOf(value, row.node) : undefined;
  if (type === undefined) {
    if (kind === 'object') type = 'OBJECT';
    else if (kind === 'list') type = 'ARRAY';
    else type = declared.find((t) => t !== 'NULL') ?? declared[0] ?? 'STRING';
  }
  let text = '';
  if (kind === 'string') text = value as string;
  else if (kind === 'number' || kind === 'boolean') text = showValue(value!);
  return { text, type };
}

/** Removes the objects above a path that the edit made and that are empty now. */
function prune(base: Json, draft: Json, path: Path): Json {
  let out = draft;
  for (let up = path.length - 1; up > 0; up--) {
    const parent = path.slice(0, up);
    if (typeof parent[parent.length - 1] !== 'string' || getAt(base, parent) !== undefined) break;
    const now = getAt(out, parent);
    if (kindOf(now as Json) !== 'object' || Object.keys(now as object).length > 0) break;
    out = removeAt(out, parent);
  }
  return out;
}

const lastIsField = (path: Path) => path.length > 0 && typeof path[path.length - 1] === 'string';
const forEveryElement = (row: Row) => row.path.includes('*');

/**
 * A row gets an input when the model has a simple type for it other than NULL,
 * and an object or list there is one the model has seen. A field the model has
 * only seen null in, or a value where it has only seen objects or lists, has
 * none: the tree keeps each field to its types.
 */
function hasInput(row: Row, kinds: string[]): boolean {
  if (!kinds.some((t) => t !== 'NULL' && !isContainer(t))) return false;
  if (row.shape === 'object') return kinds.includes('OBJECT');
  if (row.shape === 'list') return kinds.includes('ARRAY');
  return true;
}

/** Why a first value needs another model: it has only seen null here. */
export function onlyNull(row: Row): boolean {
  const node = row.node;
  return node !== undefined && !node.fields && !node.element && node.types.length > 0 && node.types.every((t) => t === 'NULL');
}

/**
 * A value whose shape the model does not have here: an object or a list where
 * it has none, or a simple value where it has only objects or lists. The tree
 * has no input for it; the JSON editor can change it.
 */
export function misfitShape(row: Row): boolean {
  if (!row.node || !row.set || row.value === undefined || row.value === null || forEveryElement(row)) return false;
  const kinds = choices(row.node);
  if (row.shape === 'object') return !kinds.includes('OBJECT');
  if (row.shape === 'list') return !kinds.includes('ARRAY');
  return !onlyNull(row) && !kinds.some((t) => t !== 'NULL' && !isContainer(t));
}

/** What can be done with a row while editing. */
export function editsOf(row: Row, editor: TreeEditor): { value: boolean; setNull: boolean; remove: boolean; undo: boolean } {
  if (row.change === 'removed') {
    // A removed list element comes back in the JSON editor only.
    return { value: false, setNull: false, remove: false, undo: lastIsField(row.path) };
  }
  if (forEveryElement(row)) return { value: false, setNull: false, remove: false, undo: false };
  const kinds = row.node ? choices(row.node) : [];
  const simple = row.shape === 'leaf';
  const field = lastIsField(row.path);
  const problem = editor.inputOf(row).problem !== undefined;
  return {
    value: hasInput(row, kinds),
    setNull: simple && field && row.value !== null,
    remove: field && row.set,
    undo: problem || row.change === 'changed' || (row.change === 'added' && field),
  };
}

/**
 * The draft of an edit of the loaded data. Typed text is checked against the
 * type chosen for its row: a valid value goes into the data at once, an
 * invalid one stays in its row with its problem, and the data keeps the last
 * valid value. Editing starts only with a model.
 */
export function useDraft(loaded: Json | undefined, model: Model | undefined, loadedTx?: string): Draft {
  const [state, setState] = useState<State>();
  // The state as last drawn: a callback made before, such as one waiting for a newer version, reads it now.
  const now = useRef(state);
  now.current = state;

  const start = useCallback(() => {
    if (loaded === undefined || model === undefined) return;
    setState({ base: loaded, tx: loadedTx, draft: loaded, inputs: NO_INPUTS });
  }, [loaded, loadedTx, model]);
  const discard = useCallback(() => setState(undefined), []);
  const replace = useCallback(
    (data: Json) => setState((s) => (s ? { base: s.base, tx: s.tx, draft: data, inputs: NO_INPUTS } : s)),
    [],
  );

  const edit = useCallback((change: (s: State) => State) => setState((s) => (s ? change(s) : s)), []);

  const actions = useMemo(
    () => ({
      setText(row: Row, text: string) {
        edit((s) => {
          const { type } = inputIn(s, row);
          if (isContainer(type) || type === 'NULL') return s;
          const checked = checkInput(text, type);
          const problem = 'problem' in checked ? checked.problem : undefined;
          const inputs = withInput(s.inputs, row.id, { path: row.path, text, type, problem });
          return 'value' in checked ? { ...s, draft: setAt(s.draft, row.path, checked.value), inputs } : { ...s, inputs };
        });
      },
      setType(row: Row, type: string) {
        edit((s) => {
          if (isContainer(type)) return { ...s, draft: setAt(s.draft, row.path, emptyOf(type)), inputs: dropAt(s.inputs, row.path) };
          if (type === 'NULL') return { ...s, draft: setAt(s.draft, row.path, null), inputs: dropAt(s.inputs, row.path) };
          const now = inputIn(s, row);
          const text = isContainer(now.type) ? '' : now.text;
          const checked = checkInput(text, type);
          const problem = 'problem' in checked ? checked.problem : undefined;
          const inputs = withInput(dropAt(s.inputs, row.path), row.id, { path: row.path, text, type, problem });
          return 'value' in checked ? { ...s, draft: setAt(s.draft, row.path, checked.value), inputs } : { ...s, inputs };
        });
      },
      setNull(row: Row) {
        edit((s) => ({ ...s, draft: setAt(s.draft, row.path, null), inputs: dropAt(s.inputs, row.path) }));
      },
      remove(row: Row) {
        edit((s) => ({
          ...s,
          draft: prune(s.base, removeAt(s.draft, row.path), row.path),
          inputs: dropAt(s.inputs, row.path),
        }));
      },
      undo(row: Row) {
        edit((s) => {
          const inputs = dropAt(s.inputs, row.path);
          let draft = s.draft;
          if (row.change === 'changed') {
            const before = row.other !== undefined ? row.other : getAt(s.base, row.path);
            if (before !== undefined) draft = setAt(draft, row.path, before);
          } else if (row.change === 'added' && lastIsField(row.path)) {
            draft = prune(s.base, removeAt(draft, row.path), row.path);
          } else if (row.change === 'removed' && lastIsField(row.path) && row.value !== undefined) {
            draft = setAt(draft, row.path, row.value);
          }
          return { ...s, draft, inputs };
        });
      },
    }),
    [edit],
  );

  const tree = useMemo<TreeEditor>(() => ({ ...actions, inputOf: (row: Row) => inputIn(state, row) }), [actions, state]);

  const base = state?.base;
  const draft = state?.draft;
  const diff = useMemo(() => (base !== undefined && draft !== undefined ? compare(base, draft) : undefined), [base, draft]);
  const changes = useMemo(() => (diff ? changesOf(diff) : NO_CHANGES), [diff]);
  const inputs = state?.inputs;
  const problems = useMemo(() => {
    if (!inputs || inputs.size === 0) return NO_PROBLEMS;
    const out = new Map<string, string>();
    for (const [id, input] of inputs) if (input.problem !== undefined) out.set(id, input.problem);
    return out.size === 0 ? NO_PROBLEMS : out;
  }, [inputs]);

  const rebaseOnto = useCallback((latest: { data: Json; transactionId: string }): Rebased => {
    const s = now.current;
    if (!s) return { data: latest.data, overlapping: [], unplaced: [] };
    const rebased = rebase(changesOf(compare(s.base, s.draft)), s.base, latest.data);
    const next = { base: latest.data, tx: latest.transactionId, draft: rebased.data, inputs: NO_INPUTS };
    now.current = next;
    setState(next);
    return rebased;
  }, []);

  const kept = useCallback((): KeptEdit | undefined => {
    if (!state) return undefined;
    const inputs = [...state.inputs].map(([id, input]) => ({ id, ...input }));
    return state.tx === undefined
      ? { base: state.base, data: state.draft, inputs }
      : { base: state.base, transactionId: state.tx, data: state.draft, inputs };
  }, [state]);
  const restore = useCallback((edit: KeptEdit) => {
    const inputs = new Map<string, Input>();
    for (const { id, ...input } of edit.inputs) inputs.set(id, input);
    setState({ base: edit.base, tx: edit.transactionId, draft: edit.data, inputs: inputs.size === 0 ? NO_INPUTS : inputs });
  }, []);

  return {
    kept,
    restore,
    editing: state !== undefined,
    start,
    discard,
    data: state ? state.draft : (loaded ?? null),
    changes,
    problems,
    tree,
    replace,
    loaded: state ? state.base : loaded,
    loadedTx: state ? state.tx : loadedTx,
    rebaseOnto,
    diff,
  };
}

/** What would be lost by ending the edit now. */
export interface Loss {
  /** Fields changed or with invalid input, each once, changes left to redo, and overlapping ones not decided for mine. */
  count: number;
  /** JSON text that was not taken over yet. */
  json: boolean;
}

/**
 * What ending the edit would throw away: what Cancel, leaving the page and the
 * edit kept for signing in again all go by. Nothing when there is nothing.
 */
export function toLose(
  changes: readonly Change[],
  problems: ReadonlyMap<string, string>,
  redo: readonly Change[],
  typedJson: string | undefined,
  /** Changes that overlapped theirs, whose value of mine the draft does not hold. */
  overlapping: readonly Change[] = [],
): Loss | undefined {
  const lost = new Set(changes.map((c) => formatPath(c.path)));
  for (const id of problems.keys()) lost.add(id);
  for (const c of overlapping) lost.add(formatPath(c.path));
  for (const c of redo) lost.add(`redo ${formatPath(c.path)}`);
  const json = typedJson !== undefined;
  return lost.size === 0 && !json ? undefined : { count: lost.size, json };
}

/** An edit kept in the tab while its person signs in again. */
export interface StoredDraft extends KeptEdit {
  entityId: string;
  /** The id of the person who made it. */
  person: string;
  typedJson?: string;
  /** Changes moved onto a newer version that overlap theirs. */
  overlapping: Change[];
  /** Changes left to redo by hand. */
  unplaced: Change[];
}

type Fields = { [field: string]: Json };

function changeJson(c: Change): Json {
  const out: Fields = { kind: c.kind, path: [...c.path] };
  if (c.beforePath !== undefined) out.beforePath = [...c.beforePath];
  if (c.before !== undefined) out.before = c.before;
  if (c.after !== undefined) out.after = c.after;
  return out;
}

/**
 * Keeps the edit in this tab. Written by the viewer's own writer and read back
 * by parseExact, so every digit stays. Storage that is full or off keeps nothing.
 */
export function storeDraft(draft: StoredDraft): void {
  const out: Fields = {
    entityId: draft.entityId,
    person: draft.person,
    base: draft.base,
    data: draft.data,
    inputs: draft.inputs.map((i) => {
      const input: Fields = { id: i.id, path: [...i.path], text: i.text, type: i.type };
      if (i.problem !== undefined) input.problem = i.problem;
      return input;
    }),
    overlapping: draft.overlapping.map(changeJson),
    unplaced: draft.unplaced.map(changeJson),
  };
  if (draft.transactionId !== undefined) out.transactionId = draft.transactionId;
  if (draft.typedJson !== undefined) out.typedJson = draft.typedJson;
  try {
    sessionStorage.setItem(ENTITY_DRAFT_KEY, showValue(out));
  } catch {
    // Nothing more can be done: the page is going away.
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isPath = (v: unknown): v is Path => Array.isArray(v) && v.every((s) => typeof s === 'string' || typeof s === 'number');
const KINDS: readonly unknown[] = ['changed', 'added', 'removed'];

function readChange(v: unknown): Change | undefined {
  if (!isObject(v) || !KINDS.includes(v.kind) || !isPath(v.path)) return undefined;
  if (v.beforePath !== undefined && !isPath(v.beforePath)) return undefined;
  const out: Change = { kind: v.kind as Change['kind'], path: v.path };
  if (v.beforePath !== undefined) out.beforePath = v.beforePath as Path;
  if (v.before !== undefined) out.before = v.before as Json;
  if (v.after !== undefined) out.after = v.after as Json;
  return out;
}

function readInput(v: unknown): KeptInput | undefined {
  if (!isObject(v) || !isText(v.id) || !isPath(v.path) || !isText(v.text) || !isText(v.type)) return undefined;
  const problem = v.problem;
  if (problem !== undefined && !isText(problem)) return undefined;
  const out: KeptInput = { id: v.id, path: v.path, text: v.text, type: v.type };
  if (isText(problem)) out.problem = problem;
  return out;
}

function readList<T>(v: unknown, read: (item: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: T[] = [];
  for (const item of v) {
    const one = read(item);
    if (one === undefined) return undefined;
    out.push(one);
  }
  return out;
}

function parseStored(text: string): StoredDraft | undefined {
  let v: unknown;
  try {
    v = parseExact(text);
  } catch {
    return undefined;
  }
  if (!isObject(v) || !isText(v.entityId) || !isText(v.person) || !('base' in v) || !('data' in v)) return undefined;
  const { transactionId, typedJson } = v;
  if (transactionId !== undefined && !isText(transactionId)) return undefined;
  if (typedJson !== undefined && !isText(typedJson)) return undefined;
  const inputs = readList(v.inputs, readInput);
  const overlapping = readList(v.overlapping, readChange);
  const unplaced = readList(v.unplaced, readChange);
  if (!inputs || !overlapping || !unplaced) return undefined;
  const out: StoredDraft = { entityId: v.entityId, person: v.person, base: v.base as Json, data: v.data as Json, inputs, overlapping, unplaced };
  if (isText(transactionId)) out.transactionId = transactionId;
  if (isText(typedJson)) out.typedJson = typedJson;
  return out;
}

/** The edit kept in this tab. One that cannot be read is deleted. */
export function readStoredDraft(): StoredDraft | undefined {
  let text: string | null;
  try {
    text = sessionStorage.getItem(ENTITY_DRAFT_KEY);
  } catch {
    return undefined;
  }
  if (text === null) return undefined;
  const read = parseStored(text);
  if (read === undefined) dropStoredDraft();
  return read;
}

/** Deletes the edit kept in this tab; given an entity, only when it is of that entity. */
export function dropStoredDraft(entityId?: string): void {
  try {
    if (entityId !== undefined) {
      const text = sessionStorage.getItem(ENTITY_DRAFT_KEY);
      if (text === null) return;
      const read = parseStored(text);
      if (read !== undefined && read.entityId !== entityId) return;
    }
    sessionStorage.removeItem(ENTITY_DRAFT_KEY);
  } catch {
    // Storage that cannot be used holds nothing.
  }
}
