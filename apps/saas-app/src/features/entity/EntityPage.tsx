import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { App, Button, theme, Typography, type InputRef } from 'antd';
import { Link, useBlocker, useLocation, useNavigate, type Location } from 'react-router-dom';
import { MODELS, modelName, placeOf, tabAddress } from '../../addresses';
import { keepsNumbers } from '../../api/exactJson';
import { writeFindRequest, type FindRequest } from '../../api/instances/findRequest';
import { readJson } from '../../api/readJson';
import { beforeLoginRedirect, isLoginRedirectSuppressed } from '../../api/redirect';
import { reportUnsavedWork, type UnsavedWork } from '../../auth/unsavedWork';
import { useSession } from '../../auth/useSession';
import type { ModelRef } from '../../api/workflows/workflowDocTypes';
import { RedoList } from './edit/RedoList';
import { Review } from './edit/Review';
import { dropStoredDraft, editsOf, readStoredDraft, storeDraft, toLose, useDraft, type Loss } from './edit/useDraft';
import { changesOf, compare } from './lib/compare';
import { canPick, pickKey, pickOff } from './lib/conditions';
import { formatJson, kindOf, type Json } from './lib/json';
import { inDialog, inHiddenTab, inTextField } from './lib/keys';
import { formatPath, getAt, isInside, parsePath, type Path } from './lib/path';
import { ancestorIds, changedRows, copyText, hasFieldHistory, visibleRows, type Row } from './lib/rows';
import { findInEntity, parentsOf, type Found } from './lib/search';
import { readPicks, writePicks, type Ticked } from './lib/picks';
import { exactPlace, keepRedo, mineAt, undecided, type Rebased } from './lib/rebase';
import { markOf, type Mark, type Version } from './lib/versions';
import { SidePanel } from './side/SidePanel';
import { Timeline, type TimelineLayout } from './timeline/Timeline';
import { SearchTray } from './tray/SearchTray';
import { Tree } from './tree/Tree';
import { CompareWith } from './CompareWith';
import type { TransitionsProps } from './edit/Transitions';
import { Header, type EditActionsProps } from './Header';
import { Notice } from './Notice';
import { EditLine, PathBack, SearchLine, Toolbar } from './Toolbar';
import { isNotFound, statusOf, useEntity, useVersion, useVersionData } from './useEntity';
import { useOwnAddress, useViewState } from './useViewState';
import { ChoiceSwitch } from './ChoiceSwitch';
import { WorkflowView } from './run/WorkflowView';
import './EntityPage.css';

const CodeView = lazy(() => import('../../components/CodeView').then((m) => ({ default: m.CodeView })));

const NO_MODEL = 'The model of this entity could not be loaded, so the fields it does not have are unknown.';
const EDIT_DELETED = 'A deleted entity cannot be changed.';
const EDIT_EARLIER = 'Editing works on the latest version.';
const EDIT_NUMBERS = 'This browser cannot keep every digit of a number, so editing is off.';
const EDIT_NO_MODEL = 'Without the model, values cannot be checked, so editing is off.';
const FINISH_FIRST = 'Finish or cancel the edit first.';
const TRANSITIONS_EARLIER = 'Transitions work on the latest version.';
const TRANSITIONS_NUMBERS = 'This browser cannot keep every digit of a number, so transitions are off.';
const NO_SEARCH_IN_JSON = 'Search works in the tree while you edit';
const fixValues = (n: number) => `Fix ${n} ${n === 1 ? 'value' : 'values'} first`;
const NONE: ReadonlySet<string> = new Set();
const NO_CHANGES: Rebased['unplaced'] = [];
const NOTHING: Found = { here: [], outside: 0, unset: 0 };

const NO_TICKS: Ticked[] = [];

export interface EntityPageProps {
  entityId: string;
}

/** The set with the ids added; the same set when it has them all already. */
function withAll(set: ReadonlySet<string>, more: Iterable<string>): ReadonlySet<string> {
  let out: Set<string> | undefined;
  for (const id of more) {
    if (set.has(id)) continue;
    out ??= new Set(set);
    out.add(id);
  }
  return out ?? set;
}

/** The version in an address. */
const versionIn = (location: Location) => new URLSearchParams(location.search).get('v');

/** Another page, another entity or another version: going there leaves the edit. The model in the address does not count. */
const leaves = (now: Location, next: Location) =>
  placeOf(now.pathname).entityId !== placeOf(next.pathname).entityId || versionIn(now) !== versionIn(next);

/**
 * The history state of the list of entities when it opened this entity from a result: Back to entities takes
 * it along, and the list shows that result again. The list reads it, so only its kind is checked here.
 */
function cameFrom(state: unknown): Record<string, unknown> | undefined {
  if (typeof state !== 'object' || state === null) return undefined;
  const { from } = state as Record<string, unknown>;
  return typeof from === 'object' && from !== null && typeof (from as Record<string, unknown>).find === 'string'
    ? (from as Record<string, unknown>)
    : undefined;
}

/** The way back: to the entities of the model, or to all models while none is known. */
function BackLink({ modelRef, from }: { modelRef?: ModelRef; from?: Record<string, unknown> }) {
  if (modelRef === undefined) return <Link to={MODELS} className="entity-page__back">All models</Link>;
  return <Link to={tabAddress(modelRef, 'entities')} state={from} className="entity-page__back">Back to entities</Link>;
}

/**
 * One entity: its data as a tree or as JSON, with search, the versions in
 * the address and the notices about what is shown. The id names the entity,
 * and the entity names its model, which the address gets when it names another. The address holds the version, the field,
 * the view and the part open alone; never a value. Other parameters, such as
 * the model in an address from before, are left as they are and not read.
 */
export function EntityPage({ entityId }: EntityPageProps) {
  const { message, modal } = App.useApp();
  const { token } = theme.useToken();
  const [view, setView, keepInEntry] = useViewState();
  const { state: entry, pathname } = useLocation();
  const from = useMemo(() => cameFrom(entry), [entry]);
  const person = useSession().session?.person?.id;
  const entity = useEntity(entityId);
  const { latest, versions, deleted } = entity;
  useOwnAddress(entityId, entity.ref);
  const back = <BackLink modelRef={entity.ref ?? placeOf(pathname).model} from={from} />;

  // The version shown: the one in the address, if it exists, else the latest.
  const latestTx = latest.data?.meta?.transactionId;
  const asked = view.version !== undefined && view.version !== latestTx ? view.version : undefined;
  const listed = versions.length > 0 ? versions.some((v) => v.transactionId === asked) : undefined;
  const other = useVersion(entityId, asked !== undefined && listed !== false ? asked : undefined);
  // Missing: not in the list, or cyoda-go does not find it. Any other failure can be tried again.
  const missingVersion = asked !== undefined && (listed === false || (other.isError && isNotFound(other.error)));
  const failedVersion = asked !== undefined && !missingVersion && other.isError;
  const askedNumber = asked === undefined ? undefined : versions.find((v) => v.transactionId === asked)?.number;
  const wanted = asked !== undefined && !missingVersion && !failedVersion ? other.data : latest.data;
  // While another version loads, the one shown before stays, so that the tree and the panel keep the focus.
  const loadingVersion = asked !== undefined && !missingVersion && !failedVersion && other.data === undefined;
  const [held, setHeld] = useState(wanted);
  if (wanted !== undefined && wanted !== held) setHeld(wanted);
  const envelope = wanted ?? (loadingVersion ? held : undefined);
  const shownTx = envelope?.meta?.transactionId;
  const earlier = shownTx !== undefined && latestTx !== undefined && shownTx !== latestTx;
  const viewed = useMemo<Json | undefined>(() => (envelope ? ((envelope.data ?? {}) as Json) : undefined), [envelope]);

  const model = entity.model.data;
  const modelFailed = entity.model.isError || (latest.isSuccess && entity.ref === undefined);

  // Editing works on the latest version; the draft keeps the one it started from.
  const latestData = useMemo<Json | undefined>(
    () => (latest.data ? ((latest.data.data ?? {}) as Json) : undefined),
    [latest.data],
  );
  const draft = useDraft(latestData, model, latestTx);
  const editing = draft.editing;
  // An edit is never running unseen: Edit, an edit given back and an address that leads there all go to Data.
  const inWorkflow = view.show === 'workflow' && !editing;
  useEffect(() => {
    if (editing && view.show === 'workflow') setView({ show: 'data' }, 'replace');
  }, [editing, view.show, setView]);
  // What the page shows: the draft while editing.
  const data = editing ? draft.data : viewed;
  let editOff: EditActionsProps['editOff'];
  if (deleted !== undefined) editOff = { reason: EDIT_DELETED };
  else if (earlier || loadingVersion) editOff = { reason: EDIT_EARLIER };
  else if (!keepsNumbers()) editOff = { reason: EDIT_NUMBERS };
  else if (model === undefined) editOff = modelFailed ? { reason: EDIT_NO_MODEL } : {};
  else if (latestData === undefined) editOff = {};
  const [reviewing, setReviewing] = useState(false);
  // The changes moved onto a newer version: those that overlap and can be chosen, and those to redo by hand.
  // Kept until the edit ends; a later rebase adds what it could not place to what is left.
  const [rebased, setRebased] = useState<Rebased>();
  // A change to redo leaves the list once the draft has my value at its path.
  const redo = useMemo(
    () => (editing && rebased ? rebased.unplaced.filter((c) => !mineAt(c, c.path, draft.data)) : NO_CHANGES),
    [editing, rebased, draft.data],
  );
  // Overlapping changes whose value of mine the draft does not hold: they are only in the review's choice.
  const overlapLeft = useMemo(
    () =>
      editing && rebased && rebased.overlapping.length > 0 && draft.loaded !== undefined
        ? undecided(rebased.overlapping, draft.loaded, draft.data)
        : NO_CHANGES,
    [editing, rebased, draft.loaded, draft.data],
  );
  // The save just made, and the version it was made on: the page shows the one compared with the other.
  const [saved, setSaved] = useState<{ tx: string; before: string; note?: string; shown?: boolean }>();
  // The row whose input gets the focus.
  const [focusRequest, setFocusRequest] = useState<{ id: string }>();
  const [unsetWanted, setUnsetWanted] = useState(false);
  const showUnset = unsetWanted && model !== undefined;

  // The part open alone, when the shown version has it.
  const [root, partGone] = useMemo((): [Path, boolean] => {
    if (view.alone === undefined || data === undefined) return [[], false];
    const path = parsePath(view.alone);
    const at = path && getAt(data, path);
    return path && at !== undefined && (kindOf(at) === 'object' || kindOf(at) === 'list') ? [path, false] : [[], true];
  }, [view.alone, data]);
  const part = useMemo(() => (data === undefined ? undefined : getAt(data, root)), [data, root]);
  // A part the shown version lacks leaves the address, and a notice says so until another version or part is shown.
  const [missingPart, setMissingPart] = useState<{ path: string; tx?: string }>();
  // In Workflow nothing leaves the address, so that Data is found again as it was.
  const goneAlone = partGone && !loadingVersion && !inWorkflow ? view.alone : undefined;
  useEffect(() => {
    if (goneAlone === undefined) return;
    setMissingPart({ path: goneAlone, tx: shownTx });
    setView({ alone: undefined }, 'replace');
  }, [goneAlone, shownTx, setView]);
  useEffect(() => {
    if (root.length > 0) setMissingPart(undefined);
  }, [root]);
  useEffect(() => setMissingPart((now) => (now && now.tx !== shownTx ? undefined : now)), [shownTx]);

  // Comparing with the version in the address, when it is listed, has data and is not the one shown.
  const comparable = useMemo(
    () => versions.filter((v) => v.kind !== 'deleted' && v.transactionId !== undefined),
    [versions],
  );
  const withVersion = view.compareWith === undefined ? undefined : comparable.find((v) => v.transactionId === view.compareWith);
  const listKnown = versions.length > 0;
  useEffect(() => {
    if (view.compareWith === undefined || !listKnown || inWorkflow) return;
    if (withVersion === undefined || view.compareWith === shownTx) setView({ compareWith: undefined }, 'replace');
  }, [view.compareWith, listKnown, withVersion, shownTx, inWorkflow, setView]);
  // After a save: once the latest is a newer version, it is compared with the one the edit started from.
  useEffect(() => {
    if (saved === undefined || saved.shown || latestTx === undefined || latestTx === saved.before) return;
    setView({ compareWith: saved.before }, 'replace');
    setSaved({ ...saved, shown: true });
  }, [saved, latestTx, setView]);
  const savedNumber = saved === undefined ? undefined : versions.find((v) => v.transactionId === saved.tx)?.number;
  let savedText: string | undefined;
  if (saved !== undefined && (savedNumber !== undefined || entity.versionsFailed)) {
    const first = savedNumber === undefined ? 'Saved.' : `Saved as version ${savedNumber}.`;
    savedText = saved.note === undefined ? first : `${first} ${saved.note}`;
  }

  // An edit is compared with the version it started from, not with another.
  const comparing = !editing && withVersion !== undefined && shownTx !== undefined && withVersion.transactionId !== shownTx;
  const otherTx = comparing ? withVersion.transactionId : undefined;
  const otherQuery = useVersion(entityId, otherTx !== latestTx ? otherTx : undefined);
  const otherEnvelope = otherTx === undefined ? undefined : otherTx === latestTx ? latest.data : otherQuery.data;
  const otherData = useMemo<Json | undefined>(
    () => (otherEnvelope ? ((otherEnvelope.data ?? {}) as Json) : undefined),
    [otherEnvelope],
  );
  // The other version is before, the shown one after: an addition is only in the shown version.
  const diff = useMemo(
    () => (comparing && otherData !== undefined && data !== undefined && otherData !== data ? compare(otherData, data) : undefined),
    [comparing, otherData, data],
  );
  const compareState = diff !== undefined ? 'ready' : otherTx !== latestTx && otherQuery.isError ? 'failed' : 'loading';
  const otherName = withVersion === undefined ? undefined : `version ${withVersion.number}`;
  // The version Compare takes: the one before the shown one, on the first the next one.
  const shownAt = comparable.findIndex((v) => v.transactionId === shownTx);
  const defaultOther = shownAt < 0 || comparable.length < 2 ? undefined : comparable[shownAt > 0 ? shownAt - 1 : 1];
  const compareReason =
    comparable.length === 1 ? 'There is only one version.' : entity.versionsFailed ? 'Compare needs the list of versions, which could not be loaded.' : undefined;
  // The changes of the second line: those of the comparison, or while editing in the tree those of the draft.
  // Typing stays quick: the edit's changes follow the deferred draft.
  const editDiff = useDeferredValue(editing && view.view === 'tree' ? draft.diff : undefined);
  const editData = useDeferredValue(editing ? draft.data : undefined);
  const lineDiff = comparing ? diff : editDiff;
  const lineData = comparing ? data : editData;
  const changes = useMemo(
    () =>
      lineDiff === undefined || lineData === undefined
        ? undefined
        : changedRows({ data: lineData, root, open: NONE, showUnset: false, diff: lineDiff }),
    [lineDiff, lineData, root],
  );
  // The step position belongs to one comparison: a new one starts before the first change. While editing
  // the changes are new on every keystroke: the row stepped to keeps its place while it is still a change.
  const [stepped, setStepped] = useState<{ of?: typeof changes; at: number; id?: string }>({ at: -1 });
  let changeAt = -1;
  if (changes !== undefined && stepped.of === changes) changeAt = stepped.at;
  else if (changes !== undefined && editing && stepped.id !== undefined) changeAt = changes.top.indexOf(stepped.id);
  const [onlyChanges, setOnlyChanges] = useState(false);
  // Only changes ends with the comparison or the edit, also when Back ends it.
  const lineShown = comparing || editing;
  useEffect(() => {
    if (!lineShown) setOnlyChanges(false);
  }, [lineShown]);

  const [open, setOpen] = useState<ReadonlySet<string>>(NONE);
  const [selected, setSelected] = useState<string | undefined>(view.field);

  // Search. Typing stays quick: the tree follows the deferred text.
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const q = deferred.trim();
  const [hit, setHit] = useState(-1);
  const [only, setOnly] = useState(false);
  const [jsonHits, setJsonHits] = useState(0);
  const found = useMemo(
    () => (data === undefined || q === '' ? NOTHING : findInEntity(q, { data, model, root, open: NONE, showUnset })),
    [q, data, model, root, showUnset],
  );

  // A new query opens what it needs, once: a later Collapse all wins until the query or the version changes.
  const searchKey = (text: string) => `${shownTx ?? ''}\n${text}`;
  const searched = useRef('');
  const key = searchKey(q);
  useEffect(() => {
    if (key === searched.current) return;
    searched.current = key;
    setHit(-1);
    if (found.here.length > 0) setOpen((now) => withAll(now, parentsOf(found.here)));
  }, [key, found]);

  // The field in the address is selected and shown.
  useEffect(() => {
    setSelected(view.field);
    if (view.field !== undefined) setOpen((now) => withAll(now, ancestorIds(view.field!)));
  }, [view.field]);

  const tree = view.view === 'tree';

  // Editing as JSON. The text typed there stays until it is taken over by the draft, which happens
  // when the JSON view is left or Review changes is pressed. Undefined: the text is the draft's.
  const [typedJson, setTypedJson] = useState<string>();
  const [jumpTo, setJumpTo] = useState<{ line: number; at: number }>();
  const jsonEditing = editing && !tree;
  const draftText = useMemo(() => (jsonEditing ? formatJson(draft.data) : ''), [jsonEditing, draft.data]);
  const slowJson = useDeferredValue(typedJson);
  const readTyped = useMemo(() => (editing && slowJson !== undefined ? readJson(slowJson) : undefined), [editing, slowJson]);
  const jsonProblem = typedJson !== undefined && readTyped !== undefined && 'line' in readTyped ? readTyped : undefined;
  // Follows the deferred text: typing stays quick.
  const slowChanges = useMemo(
    () =>
      slowJson !== undefined && readTyped !== undefined && 'value' in readTyped && draft.loaded !== undefined
        ? changesOf(compare(draft.loaded, readTyped.value)).length
        : undefined,
    [slowJson, readTyped, draft.loaded],
  );
  const pendingChanges = typedJson === undefined ? undefined : slowChanges;
  const reviewOff = jsonProblem ? `Fix the JSON first (line ${jsonProblem.line}).` : undefined;
  const onJsonChange = useCallback(
    (text: string) => {
      setAnnounced('');
      setTypedJson(text === draftText ? undefined : text);
    },
    [draftText],
  );
  // The typed text goes to the draft. Without a value it stays, and the cursor goes to the problem.
  // Said to screen readers only when an attempt fails: typing stays quiet.
  const [announced, setAnnounced] = useState('');
  // The region is emptied first, so that the same text said again is announced again.
  const sayLater = useRef<number>();
  const say = useCallback((text: string) => {
    setAnnounced('');
    window.clearTimeout(sayLater.current);
    sayLater.current = window.setTimeout(() => setAnnounced(text), 50);
  }, []);
  useEffect(() => () => window.clearTimeout(sayLater.current), []);
  const failWith = (problem: { line: number; message: string }) => {
    setJumpTo({ line: problem.line, at: Date.now() });
    say(`Line ${problem.line}: ${problem.message}`);
  };
  const jsonMessageId = useId();
  const takeJson = (): boolean => {
    if (typedJson === undefined) return true;
    const read = readJson(typedJson);
    if (!('value' in read)) {
      failWith(read);
      return false;
    }
    draft.replace(read.value);
    setTypedJson(undefined);
    // A jump asked for before must not move the cursor when the editor is shown again.
    setJumpTo(undefined);
    return true;
  };
  // The address can lead back to the tree (Back) without the button. Valid text is taken over then.
  // Invalid text is dropped only after the user confirms; otherwise the JSON view comes back.
  const takeJsonAgain = useRef(takeJson);
  takeJsonAgain.current = takeJson;
  const asking = useRef(false);
  const backToJson = useRef<() => void>();
  backToJson.current = () => setView({ view: 'json' }, 'replace');
  const dropTyped = useRef<() => void>();
  dropTyped.current = () => setTypedJson(undefined);
  useEffect(() => {
    if (!editing || !tree || typedJson === undefined || asking.current) return;
    if ('value' in readJson(typedJson)) {
      takeJsonAgain.current();
      return;
    }
    asking.current = true;
    modal.confirm({
      title: 'Discard your changes?',
      content: 'Nothing has been saved yet. The JSON text has an error.',
      okText: 'Discard',
      cancelText: 'Keep editing',
      onOk: () => {
        asking.current = false;
        dropTyped.current?.();
      },
      onCancel: () => {
        asking.current = false;
        backToJson.current?.();
      },
    });
  }, [editing, tree, typedJson, modal]);
  const searchOff = jsonEditing ? NO_SEARCH_IN_JSON : undefined;
  // The address (Back, Forward) can lead to the JSON view while typed values have problems: taking the
  // JSON over later would drop them. The tree comes back instead.
  const problemsNow = draft.problems.size > 0;
  useEffect(() => {
    if (editing && !tree && problemsNow) setView({ view: 'tree' }, 'replace');
  }, [editing, tree, problemsNow, setView]);

  // What ending the edit would throw away. Cancel, leaving the page and the kept edit go by the same.
  const loss = editing ? toLose(draft.changes, draft.problems, redo, typedJson, overlapLeft) : undefined;
  const toKeep = loss !== undefined;
  // The person chose to discard while leaving: nothing is kept.
  const discarded = useRef(false);
  // The app is going to the login page: the edit is kept, and the browser does not ask.
  const leaving = useRef(false);
  // Keeps the edit in this tab, so that it is there again after signing in.
  const keepEdit = useRef<() => void>();
  keepEdit.current = () => {
    const edit = draft.kept();
    if (loss === undefined || edit === undefined || person === undefined) return;
    storeDraft({ ...edit, entityId, person, typedJson, overlapping: rebased?.overlapping ?? [], unplaced: [...redo] });
  };
  // A logout asks the page what it would discard, and says so in its confirmation.
  const unsavedNow = useRef<() => UnsavedWork | undefined>();
  unsavedNow.current = () => {
    if (loss === undefined) return undefined;
    const named = entity.ref ? `${entity.ref.entityName}.${entity.ref.modelVersion} ` : '';
    return { ...loss, of: `${named}${entityId}` };
  };
  useEffect(() => reportUnsavedWork(() => unsavedNow.current?.()), []);
  // The session ended and the app goes to the login page.
  useEffect(
    () =>
      beforeLoginRedirect(() => {
        leaving.current = true;
        keepEdit.current?.();
      }),
    [],
  );
  // The page goes away without the person choosing to discard, as when the layout finds the session gone.
  useEffect(
    () => () => {
      if (!discarded.current) keepEdit.current?.();
    },
    [],
  );
  // A reload or closing the tab: the browser asks.
  useEffect(() => {
    if (!toKeep) return undefined;
    const onUnload = (event: BeforeUnloadEvent) => {
      // A logout or the login page: not a question for the person.
      if (leaving.current || isLoginRedirectSuppressed()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [toKeep]);
  // Another page, or another version through the address (Back, Forward): the page asks.
  const blocker = useBlocker(
    useCallback(
      ({ currentLocation, nextLocation }: { currentLocation: Location; nextLocation: Location }) =>
        toKeep && leaves(currentLocation, nextLocation),
      [toKeep],
    ),
  );
  // A save on its way: leaving would hide its outcome, and "nothing has been saved" may be untrue.
  const saving = useRef(false);
  const onReviewBusy = useCallback((busy: boolean) => {
    saving.current = busy;
  }, []);
  const askLeave = useRef<() => void>();
  askLeave.current = () => {
    if (blocker.state !== 'blocked') return;
    if (saving.current) {
      blocker.reset();
      return;
    }
    if (loss === undefined) {
      blocker.proceed();
      return;
    }
    askDiscard(
      loss,
      () => {
        discarded.current = true;
        endEditing();
        blocker.proceed();
      },
      () => blocker.reset(),
    );
  };
  useEffect(() => {
    if (blocker.state === 'blocked') askLeave.current?.();
  }, [blocker.state]);

  // Back after signing in again: the edit kept for this entity and this person goes on, on the version it
  // started from. Another person's is deleted unseen.
  const [restored, setRestored] = useState(false);
  const restoreChecked = useRef(false);
  const canEdit = editOff === undefined;
  useEffect(() => {
    if (restoreChecked.current || person === undefined) return;
    const kept = readStoredDraft();
    if (kept === undefined) {
      restoreChecked.current = true;
      return;
    }
    // First: another person never keeps a draft here, of whatever entity.
    if (kept.person !== person) {
      restoreChecked.current = true;
      dropStoredDraft();
      return;
    }
    if (kept.entityId !== entityId) {
      restoreChecked.current = true;
      return;
    }
    if (editing) {
      restoreChecked.current = true;
      return;
    }
    if (!canEdit) return;
    restoreChecked.current = true;
    dropStoredDraft();
    discarded.current = false;
    draft.restore(kept);
    setTypedJson(kept.typedJson);
    if (kept.overlapping.length > 0 || kept.unplaced.length > 0) {
      setRebased({ data: kept.data, overlapping: kept.overlapping, unplaced: kept.unplaced });
    }
    setRestored(true);
  }, [person, entityId, editing, canEdit, draft]);
  // Only matches and Only changes keep the rows that pass both, and open what is needed to show them.
  // While editing, the row being edited stays although its value stops matching: its input keeps the focus.
  // An input that takes the focus selects its row.
  const matchesOnly = useMemo(() => {
    if (!only || !tree || q === '') return undefined;
    return editing && selected !== undefined && !found.here.includes(selected) ? [...found.here, selected] : found.here;
  }, [only, tree, q, editing, selected, found.here]);
  // While editing, the row being typed in stays, and so do rows with a problem: they have no change yet.
  const changesOnly = useMemo(() => {
    if (!onlyChanges || !tree || changes === undefined) return undefined;
    if (!editing) return changes;
    const extra = [...draft.problems.keys(), ...(selected === undefined ? [] : [selected])].filter((id) => !changes.all.includes(id));
    return extra.length === 0 ? changes : { all: [...changes.all, ...extra], top: [...changes.top, ...extra] };
  }, [onlyChanges, tree, changes, editing, draft.problems, selected]);
  const [onlyIds, openFor] = useMemo((): [ReadonlySet<string> | undefined, string[] | undefined] => {
    if (matchesOnly && changesOnly) {
      const changed = new Set(changesOnly.all);
      const both = matchesOnly.filter((id) => changed.has(id));
      return [new Set(both), both];
    }
    if (matchesOnly) return [new Set(matchesOnly), matchesOnly];
    if (changesOnly) return [new Set(changesOnly.all), changesOnly.top];
    return [undefined, undefined];
  }, [matchesOnly, changesOnly]);
  const shownOpen = useMemo(() => (openFor ? withAll(open, parentsOf(openFor)) : open), [openFor, open]);
  const shownDiff = editing ? draft.diff : diff;
  const treeDiff = tree ? shownDiff : undefined;
  const rows = useMemo(
    () =>
      data === undefined ? [] : visibleRows({ data, model, root, open: shownOpen, showUnset, only: onlyIds, diff: treeDiff }),
    [data, model, root, shownOpen, showUnset, onlyIds, treeDiff],
  );

  // Every place of the shown version, set or in the model, and what only the other version has:
  // tells whether the field in the address exists.
  const places = useMemo(() => {
    if (view.field === undefined || data === undefined) return undefined;
    const all = visibleRows({ data, model, root: [], open: NONE, openAll: true, showUnset: true, diff: shownDiff });
    return new Map(all.map((r) => [r.id, r]));
  }, [view.field, data, model, shownDiff]);
  // A row only the other version has exists once the comparison is there.
  const compareSettling =
    view.compareWith !== undefined && diff === undefined && compareState !== 'failed' && !entity.versionsFailed;
  const missingField =
    view.field !== undefined && places && !loadingVersion && !entity.model.isLoading && !compareSettling && !places.has(view.field)
      ? view.field
      : undefined;
  const selectedRow = view.field === undefined ? undefined : places?.get(view.field);

  // One loader of the versions' data for the page: the side panel's history and the timeline's marks.
  const markRow = hasFieldHistory(selectedRow) ? selectedRow : undefined;
  const history = useVersionData(entityId, versions, markRow !== undefined);
  const markPath = markRow?.path;
  const marks = useMemo(() => {
    if (markPath === undefined) return undefined;
    const out = new Map<string, Mark>();
    versions.forEach((v, i) => {
      if (v.kind !== 'deleted' && v.transactionId !== undefined) out.set(v.transactionId, markOf(versions, history.loaded, i, markPath));
    });
    return out;
  }, [markPath, versions, history.loaded]);
  // Without the audit, the shown and the latest version still have their state from the entity itself.
  const shownState = envelope?.meta?.state;
  const latestState = latest.data?.meta?.state;
  const timelineVersions = useMemo(
    () =>
      versions
        .filter((v) => v.kind !== 'deleted')
        .map((v) => {
          if (v.state !== undefined || v.transactionId === undefined) return v;
          const state = v.transactionId === shownTx ? shownState : v.transactionId === latestTx ? latestState : undefined;
          return state === undefined ? v : { ...v, state };
        }),
    [versions, shownTx, shownState, latestTx, latestState],
  );
  const [timelineLayout, setTimelineLayout] = useState<TimelineLayout>();

  // Values ticked to find entities, in any version. Kept by the page, never in the address: they are values.
  // Show them keeps them in the page's history entry, so that Back and reload bring them back.
  const navigate = useNavigate();
  const [picksBefore] = useState(() => readPicks(entry));
  const [ticked, setTicked] = useState<Ticked[]>(picksBefore?.ticked ?? NO_TICKS);
  const [pickedState, setPickedState] = useState<string | undefined>(picksBefore?.state);
  const shownNumber = versions.find((v) => v.transactionId !== undefined && v.transactionId === shownTx)?.number;
  const picks = useMemo(() => ticked.map((t) => t.pick), [ticked]);
  const pickKeys = useMemo(() => new Set(picks.map((p) => pickKey(p.path))), [picks]);
  const elsewhere = useMemo(() => new Set(ticked.filter((t) => t.tx !== shownTx).map((t) => t.pick)), [ticked, shownTx]);
  const setPicks = useCallback((next: Ticked[]) => {
    setTicked(next);
    if (next.length === 0) setPickedState(undefined);
  }, []);
  // Ticks a value of the shown version, or takes a tick back.
  const tickRow = useCallback(
    (row: Row) => {
      const key = pickKey(row.path);
      if (ticked.some((t) => pickKey(t.pick.path) === key)) {
        setPicks(ticked.filter((t) => pickKey(t.pick.path) !== key));
        return;
      }
      if (row.value === undefined || !canPick(row)) return;
      setPicks([...ticked, { pick: { path: row.path, value: row.value, fromVersion: shownNumber ?? 0, list: 'any' }, tx: shownTx }]);
    },
    [ticked, setPicks, shownNumber, shownTx],
  );

  // The tray stays at the bottom of the window. The data leaves room for it, and so does the scrolling
  // that brings an element into view.
  const trayShown = ticked.length > 0 && !editing && !inWorkflow && data !== undefined;
  const trayRef = useRef<HTMLDivElement>(null);
  const [trayHeight, setTrayHeight] = useState(0);
  useLayoutEffect(() => {
    const tray = trayRef.current;
    if (!trayShown || !tray) {
      setTrayHeight(0);
      return undefined;
    }
    const measure = () => setTrayHeight(tray.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tray);
    return () => observer.disconnect();
  }, [trayShown]);
  useEffect(() => {
    if (trayHeight === 0) return undefined;
    const root = document.documentElement.style;
    root.setProperty('scroll-padding-bottom', `${trayHeight}px`);
    return () => {
      root.removeProperty('scroll-padding-bottom');
    };
  }, [trayHeight]);

  // Focus goes somewhere sensible when the control that had it goes away.
  const searchRef = useRef<InputRef>(null);
  const dataRef = useRef<HTMLDivElement>(null);
  const [focusTo, setFocusTo] = useState<'search' | 'data' | 'review' | 'audit'>();
  // The control that opened the review gets the focus back when it closes.
  const reviewFrom = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (focusTo === 'search') searchRef.current?.focus();
    else if (focusTo === 'data') dataRef.current?.querySelector<HTMLElement>('[role="tree"], .cm-content')?.focus();
    else if (focusTo === 'audit') pageRef.current?.querySelector<HTMLElement>('.entity-audit h2')?.focus();
    else if (focusTo === 'review') {
      const from = reviewFrom.current;
      if (from?.isConnected) from.focus();
      else dataRef.current?.querySelector<HTMLElement>('[role="tree"], .cm-content')?.focus();
    }
    if (focusTo) setFocusTo(undefined);
  }, [focusTo]);

  // `/` goes to the search, unless the focus is in a text field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      if (inTextField(event.target) || inDialog(event.target)) return;
      const input = searchRef.current?.input;
      if (!input || inHiddenTab(input)) return;
      event.preventDefault();
      input.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // No field selected: the side panel shows the whole entity, and the focus goes to the data. In place in the
  // history, by Escape, by Deselect and by a second click on the row alike.
  const deselect = useCallback(() => {
    setSelected(undefined);
    setView({ field: undefined }, 'replace');
    setFocusTo('data');
  }, [setView]);

  // Escape clears the selected field, unless the focus is in a text field or a dialog.
  const fieldSelected = view.field !== undefined;
  useEffect(() => {
    if (!fieldSelected || inWorkflow) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (inTextField(event.target) || inDialog(event.target)) return;
      // Not in a tab that is hidden.
      if (inHiddenTab(dataRef.current)) return;
      deselect();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [fieldSelected, inWorkflow, deselect]);

  // A copy is said politely in the notices' live region too: the toast is in none. Emptied first, so that
  // a second copy is said again, and after a while, so that it is not read out later as a notice.
  const [spoken, setSpoken] = useState('');
  const speakLater = useRef<number>();
  const speak = useCallback((text: string) => {
    setSpoken('');
    window.clearTimeout(speakLater.current);
    speakLater.current = window.setTimeout(() => {
      setSpoken(text);
      speakLater.current = window.setTimeout(() => setSpoken(''), 5000);
    }, 50);
  }, []);
  useEffect(() => () => window.clearTimeout(speakLater.current), []);
  const copy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        void message.success('Copied');
        speak('Copied');
      } catch {
        void message.error('Could not copy');
        speak('Could not copy');
      }
    },
    [message, speak],
  );

  // A row chosen by pointer is a new place in the history; moving the active row by key only replaces it.
  const onSelect = useCallback(
    (id: string, how: 'pointer' | 'keyboard') => {
      setSelected(id);
      setView({ field: id }, how === 'keyboard' ? 'replace' : 'push');
    },
    [setView],
  );
  const onToggle = useCallback(
    (id: string) =>
      setOpen((now) => {
        const next = new Set(now);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  // The side panel chooses a field, or none: the whole entity.
  const onPick = useCallback(
    (id?: string) => {
      if (id !== undefined) onSelect(id, 'pointer');
      else deselect();
    },
    [onSelect, deselect],
  );
  // Choosing a version is a new place in the history; the latest one has no version in the address.
  // While editing the draft stays: no other version is shown.
  const onOpenVersion = useCallback(
    (transactionId: string) => {
      if (editing) {
        void message.info(FINISH_FIRST);
        return;
      }
      setSaved(undefined);
      setView({ version: transactionId === latestTx ? undefined : transactionId });
    },
    [setView, latestTx, editing, message],
  );
  const onCopy = useCallback((row: Row, what: 'value' | 'path') => void copy(copyText(row, what)), [copy]);
  const onOpenAlone = useCallback((row: Row) => setView({ alone: formatPath(row.path) }), [setView]);
  // Hidden, the panel leaves all its room to the data; the button that brings it back is in the toolbar. The
  // focus goes from the one button to the other.
  const [panelShown, setPanelShown] = useState(true);
  const panelButton = useRef<HTMLButtonElement>(null);
  const panelMoved = useRef(false);
  const showPanel = (shown: boolean) => {
    panelMoved.current = true;
    setPanelShown(shown);
  };
  useEffect(() => {
    if (panelMoved.current) panelButton.current?.focus();
    panelMoved.current = false;
  }, [panelShown]);

  const count = tree ? found.here.length : jsonHits;
  const step = (direction: 1 | -1) => {
    // Enter right after typing comes before the deferred search: search the text as it is now.
    const typed = query.trim();
    const late = tree && typed !== q && data !== undefined;
    const matches = late ? findInEntity(typed, { data, model, root, open: NONE, showUnset }).here : found.here;
    if (late) {
      // What the search effect would do once the deferred text arrives.
      searched.current = searchKey(typed);
      if (matches.length > 0) setOpen((was) => withAll(was, parentsOf(matches)));
    }
    const total = tree ? matches.length : count;
    const from = late ? -1 : hit;
    if (total === 0) return;
    const next = from < 0 || from >= total ? (direction > 0 ? 0 : total - 1) : (from + direction + total) % total;
    setHit(next);
    if (tree) {
      const id = matches[next];
      setOpen((now) => withAll(now, ancestorIds(id)));
      onSelect(id, 'keyboard');
    }
  };

  // The rows Only matches and Only changes keep, with their parents: stepping skips the others.
  const kept = useMemo(() => {
    if (!onlyIds) return undefined;
    const out = new Set(onlyIds);
    for (const id of onlyIds) for (const above of ancestorIds(id)) out.add(above);
    return out;
  }, [onlyIds]);
  const stepChange = (direction: 1 | -1) => {
    const list = changes?.top ?? [];
    const n = list.length;
    let next = changeAt;
    for (let tries = 0; tries < n; tries++) {
      next = next < 0 || next >= n ? (direction > 0 ? 0 : n - 1) : (next + direction + n) % n;
      if (kept && !kept.has(list[next])) continue;
      const id = list[next];
      setStepped({ of: changes, at: next, id });
      setOpen((now) => withAll(now, ancestorIds(id)));
      onSelect(id, 'keyboard');
      return;
    }
  };

  // A row only the other version has goes with it.
  const removedField = selectedRow?.change === 'removed' ? { field: undefined } : {};
  const toggleCompare = () => {
    if (comparing) setView({ compareWith: undefined, ...removedField });
    else if (defaultOther !== undefined) setView({ compareWith: defaultOther.transactionId });
  };

  const expandAll = () => {
    if (data === undefined) return;
    const all = visibleRows({ data, model, root, open: NONE, openAll: true, showUnset, diff: treeDiff });
    setOpen(new Set(all.filter((r) => r.shape !== 'leaf').map((r) => r.id)));
  };

  const showUnsetMatches = () => {
    setUnsetWanted(true);
    if (data !== undefined) {
      const all = findInEntity(q, { data, model, root, open: NONE, showUnset: true });
      setOpen((now) => withAll(now, parentsOf(all.here)));
    }
    setFocusTo('search');
  };

  const showOutside = () => {
    setView({ alone: undefined });
    if (data !== undefined) {
      const all = findInEntity(q, { data, model, root: [], open: NONE, showUnset });
      setOpen((now) => withAll(now, parentsOf(all.here)));
    }
    setFocusTo('search');
  };

  const openLevel = (path: Path) => {
    setView({ alone: path.length === 0 ? undefined : formatPath(path) });
    if (path.length === 0) setFocusTo('data');
  };

  const startEditing = () => {
    if (editOff !== undefined) return;
    discarded.current = false;
    draft.start();
    setSaved(undefined);
    setOnlyChanges(false);
    if (view.compareWith !== undefined) setView({ compareWith: undefined }, 'replace');
    // The focus goes to the input of the selected row, else to the first input.
    const target =
      rows.find((r) => r.id === selected && editsOf(r, draft.tree).value) ?? rows.find((r) => editsOf(r, draft.tree).value);
    if (tree && target) setFocusRequest({ id: target.id });
    else setFocusTo('data');
  };
  const endEditing = () => {
    draft.discard();
    setTypedJson(undefined);
    setJumpTo(undefined);
    setReviewing(false);
    setRebased(undefined);
    setRestored(false);
    dropStoredDraft(entityId);
    setFocusTo('data');
  };
  const openReview = () => {
    reviewFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setReviewing(true);
  };
  const closeReview = () => {
    setReviewing(false);
    setFocusTo('review');
  };
  // Saved: the edit ends, and once the page has the new version it is compared with the one the edit started from.
  const onSaved = (transactionId: string, note?: string) => {
    const before = draft.loadedTx;
    endEditing();
    if (before !== undefined) setSaved({ tx: transactionId, before, note });
  };
  // An overlapping change that cannot be put back exactly is one to redo, like those that could not be placed.
  const onRebased = (theirs: Json, transactionId: string) => {
    const moved = draft.rebaseOnto({ data: theirs, transactionId });
    const choosable = moved.overlapping.filter((c) => exactPlace(c, theirs, moved.data) !== undefined);
    const left = [...moved.unplaced, ...moved.overlapping.filter((c) => !choosable.includes(c))];
    setRebased((before) => ({ data: moved.data, overlapping: choosable, unplaced: keepRedo(before?.unplaced ?? [], left) }));
  };
  const selectRedo = (path: Path) => {
    const id = formatPath(path);
    onPick(id);
    if (tree) setFocusRequest({ id });
  };
  const askDiscard = (what: Loss, onDiscard: () => void, onKeep?: () => void) =>
    modal.confirm({
      title: what.json ? 'Discard your changes?' : `Discard ${what.count} ${what.count === 1 ? 'change' : 'changes'}?`,
      content: 'Nothing has been saved yet.',
      okText: 'Discard',
      cancelText: 'Keep editing',
      onOk: onDiscard,
      onCancel: onKeep,
    });
  const cancelEditing = () => {
    if (loss === undefined) {
      endEditing();
      return;
    }
    askDiscard(loss, endEditing);
  };
  // A value left with its problem is announced; moving within its row is not leaving it.
  const onDataBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    if (!editing) return;
    const rowOf = (el: EventTarget | null) => (el instanceof HTMLElement ? el.closest<HTMLElement>('[data-id]') : null);
    const row = rowOf(event.target);
    const id = row?.dataset.id;
    const problem = id === undefined ? undefined : draft.problems.get(id);
    if (problem !== undefined && rowOf(event.relatedTarget) !== row) say(`${id}: ${problem}`);
  };
  // With problems, Review leads to the first one in the order of the rows; else it opens the review.
  const review = () => {
    if (typedJson !== undefined) {
      const read = readJson(typedJson);
      if (!('value' in read)) {
        failWith(read);
        return;
      }
      draft.replace(read.value);
      setTypedJson(undefined);
      const overlaps = rebased !== undefined && draft.loaded !== undefined && undecided(rebased.overlapping, draft.loaded, read.value).length > 0;
      if (redo.length > 0 || overlaps || (draft.loaded !== undefined && changesOf(compare(draft.loaded, read.value)).length > 0)) openReview();
      return;
    }
    if (draft.problems.size === 0) {
      // With only changes to redo, or to choose, the review says there is nothing to save yet and lists them.
      if (draft.changes.length > 0 || redo.length > 0 || overlapLeft.length > 0) openReview();
      return;
    }
    if (data === undefined) return;
    const all = visibleRows({ data, model, root: [], open: NONE, openAll: true, showUnset: true });
    const first = all.find((r) => draft.problems.has(r.id));
    if (!first) return;
    if (!first.set) setUnsetWanted(true);
    setOnly(false);
    if (!isInside(first.path, root)) setView({ alone: undefined });
    if (!tree) setView({ view: 'tree' }, 'replace');
    setOpen((now) => withAll(now, ancestorIds(first.id)));
    setFocusRequest({ id: first.id });
    say(`${fixValues(draft.problems.size)}. ${first.id}: ${draft.problems.get(first.id)}`);
  };
  // Transitions send the latest version unchanged.
  let transitionsOff: TransitionsProps['off'];
  if (deleted !== undefined) transitionsOff = { reason: EDIT_DELETED };
  else if (earlier || loadingVersion) transitionsOff = { reason: TRANSITIONS_EARLIER };
  else if (editing) transitionsOff = { reason: FINISH_FIRST };
  else if (!keepsNumbers()) transitionsOff = { reason: TRANSITIONS_NUMBERS };
  const latestVersion = useMemo(
    () => (latestData !== undefined && latestTx !== undefined ? { data: latestData, transactionId: latestTx, state: latestState } : undefined),
    [latestData, latestTx, latestState],
  );
  // Fired: once the page has the new version, it is compared with the one it was fired on.
  const onFired = useCallback((transactionId: string, before: string) => setSaved({ tx: transactionId, before }), []);
  const transitions: TransitionsProps = {
    entityId,
    modelRef: entity.ref,
    latest: latestVersion,
    off: transitionsOff,
    onFired,
  };

  // The edit can be on a version older than the latest: restored onto it, or a newer one arrived meanwhile.
  const loadedNumber = versions.find((v) => v.transactionId !== undefined && v.transactionId === draft.loadedTx)?.number;
  let editingWhat: string | undefined;
  if (editing && draft.loadedTx !== undefined && latestTx !== undefined && draft.loadedTx !== latestTx) {
    editingWhat = loadedNumber === undefined ? 'Editing an earlier version; a newer version exists.' : `Editing version ${loadedNumber}; a newer version exists.`;
  }
  const editActions: EditActionsProps = {
    editing,
    editingWhat,
    editOff,
    problems: draft.problems.size,
    changes: (pendingChanges ?? draft.changes.length) + redo.length + overlapLeft.length,
    reviewOff,
    onEdit: startEditing,
    onCancel: cancelEditing,
    onReview: review,
  };

  // The version the edit started from, with its state from the entity when the audit has none.
  const loadedTx = draft.loadedTx;
  const loadedVersion = useMemo((): Version | undefined => {
    if (loadedTx === undefined) return undefined;
    const listed = versions.find((v) => v.transactionId === loadedTx);
    const state = listed?.state ?? (loadedTx === latestTx ? latestState : undefined);
    if (listed) return state === listed.state ? listed : { ...listed, state };
    // Not listed (the versions could not be loaded): 0, its number is not known.
    return { number: 0, transactionId: loadedTx, time: '', kind: 'saved', transitions: [], state };
  }, [loadedTx, versions, latestTx, latestState]);

  // Behind the review nothing can be used or read, the JSON editor included: not the page, nor
  // the menu and the header around it. The dialog is a child of the body of its own, which stays.
  const pageRef = useRef<HTMLDivElement>(null);
  // One condition for the dialog and for what is behind it: never a page that cannot be used without a dialog.
  const reviewOpen =
    reviewing && editing && draft.loaded !== undefined && loadedVersion !== undefined && model !== undefined && entity.ref !== undefined;
  useLayoutEffect(() => {
    const behind = pageRef.current?.closest('body > *');
    if (!reviewOpen || !behind) return;
    behind.setAttribute('inert', '');
    return () => behind.removeAttribute('inert');
  }, [reviewOpen]);

  const jsonText = useMemo(() => (!tree && part !== undefined ? formatJson(part) : ''), [tree, part]);

  // Not found, or not to be seen: one sentence, with the way back.
  const notFound = data === undefined && latest.isError && [403, 404].includes(statusOf(latest.error) ?? 0);
  let body: React.ReactNode;
  if (data !== undefined) {
    body = tree ? (
      <Tree
        rows={rows}
        typed={model !== undefined}
        selected={selected}
        otherVersion={otherName}
        query={q}
        onSelect={onSelect}
        onDeselect={deselect}
        onToggle={onToggle}
        onCopy={onCopy}
        onOpenAlone={onOpenAlone}
        editor={editing ? draft.tree : undefined}
        focusRequest={focusRequest}
        picks={pickKeys}
        onPick={editing ? undefined : tickRow}
        pickOff={editing ? FINISH_FIRST : undefined}
      />
    ) : (
      <Suspense fallback={<Typography.Text className="entity-page__wait">Loading…</Typography.Text>}>
        {editing ? (
          <div className="entity-page__json">
            <div className="entity-page__code">
              <CodeView
                text={typedJson ?? draftText}
                label="JSON of the entity"
                onChange={reviewOpen ? undefined : onJsonChange}
                problems={jsonProblem ? [jsonProblem] : undefined}
                goTo={jumpTo}
                invalid={jsonProblem ? { describedBy: jsonMessageId } : undefined}
              />
            </div>
            <div id={jsonMessageId} className="entity-page__json-error">
              {jsonProblem && (
                <>
                  <Typography.Text type="danger">{`Line ${jsonProblem.line}: ${jsonProblem.message}`}</Typography.Text>
                  <Button size="small" type="link" onClick={() => failWith(jsonProblem)}>
                    {`Go to line ${jsonProblem.line}`}
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : (
          <CodeView
            text={jsonText}
            label={root.length === 0 ? 'JSON of the entity' : `JSON of ${formatPath(root)}`}
            query={q}
            hit={hit}
            onHits={setJsonHits}
          />
        )}
      </Suspense>
    );
  } else if (latest.isError) {
    body = (
      <div className="entity-page__wait">
        {notFound ? (
          <>
            <Typography.Text>There is no entity with this id, or you may not see it.</Typography.Text>{' '}
            {back}
          </>
        ) : (
          <>
            <Typography.Text>The entity could not be loaded.</Typography.Text>{' '}
            <Button size="small" onClick={() => void latest.refetch()}>
              Try again
            </Button>
          </>
        )}
      </div>
    );
  } else {
    body = <Typography.Text className="entity-page__wait">Loading…</Typography.Text>;
  }

  const colours = {
    '--entity-tray-height': `${trayHeight}px`,
    '--entity-page-line': token.colorBorderSecondary,
    '--entity-page-sub': token.colorTextSecondary,
    '--entity-page-edge': token.colorTextTertiary,
    '--entity-page-radius': `${token.borderRadius}px`,
    '--entity-page-mono': token.fontFamilyCode,
    '--entity-page-text': token.colorText,
    '--entity-page-bg': token.colorBgContainer,
    '--entity-page-accent': token.colorPrimary,
    '--entity-page-hover': token.controlItemBgHover,
  } as CSSProperties;

  return (
    <div ref={pageRef} className="entity-page app-page-fill" style={colours}>
      <div className="entity-page__top">
        {!notFound && back}
        <Header
          entityId={entityId}
          title={`${entity.ref ? `${modelName(entity.ref)} ·` : 'Entity'} ${entityId.slice(0, 8)}`}
          state={envelope?.meta?.state}
          deleted={deleted !== undefined}
          onCopyId={() => void copy(entityId)}
          transitions={transitions}
          edit={editActions}
        />
        <Notice
          missingVersion={missingVersion}
          failedVersion={failedVersion ? { number: askedNumber } : undefined}
          onRetryVersion={() => void other.refetch()}
          loadingVersion={loadingVersion && data !== undefined ? { number: askedNumber } : undefined}
          missingPart={missingPart?.tx === shownTx ? missingPart?.path : undefined}
          missingField={missingField}
          earlier={
            earlier
              ? {
                  version: versions.find((v) => v.transactionId !== undefined && v.transactionId === shownTx),
                  of: versions.filter((v) => v.kind !== 'deleted').length,
                }
              : undefined
          }
          deleted={deleted}
          saved={savedText}
          spoken={spoken}
          restored={restored && editing}
          onLatest={() => {
            setView({ version: undefined });
            setFocusTo(inWorkflow ? 'audit' : 'data');
          }}
        />
        {redo.length > 0 && <RedoList changes={redo} onSelect={selectRedo} />}
        <Timeline
          versions={timelineVersions}
          shown={shownTx}
          marks={marks}
          deleted={deleted}
          failed={entity.versionsFailed ? 'versions' : entity.auditFailed ? 'audit' : undefined}
          onRetry={entity.retryVersions}
          onOpen={onOpenVersion}
          onCopy={(text) => void copy(text)}
          layout={timelineLayout}
          onLayout={setTimelineLayout}
        />
        <ChoiceSwitch
          label="Show"
          value={inWorkflow ? 'workflow' : 'data'}
          choices={[
            { label: 'Data', value: 'data' },
            { label: 'Workflow', value: 'workflow', off: editing ? FINISH_FIRST : undefined },
          ]}
          onChange={(show) => {
            if (editing) {
              if (show === 'workflow') void message.info(FINISH_FIRST);
              return;
            }
            // The tree asks for the focus of its row again when it comes back: not for an edit that is over.
            setFocusRequest(undefined);
            setView({ show });
          }}
        />
        {!inWorkflow && (
          <>
            <Toolbar
              searchRef={searchRef}
              query={query}
              onQuery={setQuery}
              onStep={step}
              view={view.view}
              searchOff={searchOff}
              viewOff={
                editing && !tree && reviewOff !== undefined
                  ? { tree: reviewOff }
                  : editing && tree && draft.problems.size > 0
                    ? { json: fixValues(draft.problems.size) }
                    : undefined
              }
              onView={(next) => {
                if (editing && next !== view.view) {
                  if (next === 'tree' && !takeJson()) return;
                  if (next === 'json' && draft.problems.size > 0) {
                    review();
                    return;
                  }
                }
                setHit(-1);
                setView({ view: next }, 'replace');
              }}
              showUnset={showUnset}
              unsetOff={model === undefined}
              unsetReason={model === undefined && modelFailed ? NO_MODEL : undefined}
              onShowUnset={() => setUnsetWanted((on) => !on)}
              comparing={comparing}
              compareOff={editing || (!comparing && defaultOther === undefined)}
              compareReason={editing ? FINISH_FIRST : comparing ? undefined : compareReason}
              onCompare={toggleCompare}
              onExpandAll={expandAll}
              onCollapseAll={() => setOpen(NONE)}
              onCopyJson={() => {
                if (jsonEditing) void copy(typedJson ?? draftText);
                else if (part !== undefined) void copy(formatJson(part));
              }}
              onShowPanel={panelShown ? undefined : () => showPanel(true)}
              showPanelRef={panelButton}
            />
            <CompareWith
              active={comparing && tree}
              versions={versions}
              shown={shownTx}
              other={withVersion}
              onChoose={(transactionId) => setView({ compareWith: transactionId, ...removedField })}
              state={compareState}
              onRetry={() => void otherQuery.refetch()}
              at={changeAt}
              count={changes?.top.length ?? 0}
              onStep={stepChange}
              only={onlyChanges}
              onOnly={() => setOnlyChanges((on) => !on)}
            />
            <EditLine
              active={editing && tree}
              at={changeAt}
              count={changes?.top.length ?? 0}
              onStep={stepChange}
              only={onlyChanges}
              onOnly={() => setOnlyChanges((on) => !on)}
            />
            <SearchLine
              active={query.trim() !== '' && searchOff === undefined}
              hit={hit}
              count={count}
              onStep={step}
              offerOnly={tree}
              only={only}
              onOnly={() => setOnly((on) => !on)}
              unset={tree ? found.unset : 0}
              onUnset={showUnsetMatches}
              outside={tree ? found.outside : 0}
              onOutside={showOutside}
            />
            {root.length > 0 && !jsonEditing && <PathBack root={root} onOpen={openLevel} />}
          </>
        )}
      </div>
      {inWorkflow && data !== undefined ? (
        <WorkflowView
          entityId={entityId}
          modelRef={entity.ref}
          refKnown={latest.isSuccess}
          versions={versions}
          shown={shownTx}
          state={shownState}
          deleted={deleted !== undefined && !earlier}
          events={entity.events}
          cut={entity.eventsCut}
          onOpenVersion={onOpenVersion}
          onCopy={(text) => void copy(text)}
        />
      ) : (
        <div className={`entity-page__main${panelShown ? '' : ' entity-page__main--alone'}`}>
          <div ref={dataRef} className="entity-page__data" onBlur={onDataBlur}>
            {body}
            {/* Only an attempt that failed, or a value left with its problem, is announced: not every keystroke. */}
            <div role="alert" className="entity-page__sr">
              {announced}
            </div>
          </div>
          {data !== undefined && panelShown && (
            <SidePanel
              row={selectedRow}
              data={data}
              model={model}
              versions={versions}
              history={history}
              otherVersion={otherName}
              onSelect={onPick}
              onOpenVersion={onOpenVersion}
              onCopy={(text) => void copy(text)}
              onOpenAlone={onOpenAlone}
              onHide={() => showPanel(false)}
              hideRef={panelButton}
              editor={editing && tree ? draft.tree : undefined}
              note={jsonEditing && selectedRow !== undefined ? 'Edit this in the JSON, or go back to the tree.' : undefined}
              onEdited={(row) => setFocusRequest({ id: row.id })}
              picked={selectedRow !== undefined && pickKeys.has(pickKey(selectedRow.path))}
              onPick={editing ? undefined : tickRow}
              pickOff={selectedRow === undefined ? undefined : pickOff(selectedRow)}
            />
          )}
        </div>
      )}
      {/* Finding entities is off while editing; the ticks stay for after. */}
      {trayShown && (
        <div ref={trayRef} className="entity-page__tray">
          <SearchTray
            picks={picks}
            elsewhere={elsewhere}
            modelRef={entity.ref}
            shownState={shownState}
            state={pickedState}
            onState={setPickedState}
            onList={(group, list) => setPicks(ticked.map((t) => (group.includes(t.pick) ? { ...t, pick: { ...t.pick, list } } : t)))}
            onRemove={(group) => {
              const next = ticked.filter((t) => !group.includes(t.pick));
              setPicks(next);
              // The tray goes: the focus goes to the data.
              if (next.length === 0) setFocusTo('data');
            }}
            onClear={() => {
              setPicks(NO_TICKS);
              setFocusTo('data');
            }}
            // As text: history keeps state as a structured clone, which would lose the digits of an ExactNumber.
            onShow={(request: FindRequest) => {
              keepInEntry({ picks: writePicks({ ticked, state: pickedState }) });
              navigate(tabAddress(request.modelRef, 'entities'), { state: writeFindRequest(request) });
            }}
          />
        </div>
      )}
      {reviewOpen && draft.loaded !== undefined && loadedVersion !== undefined && model !== undefined && entity.ref !== undefined && (
        <Review
          entityId={entityId}
          loaded={draft.loaded}
          data={draft.data}
          version={loadedVersion}
          modelRef={entity.ref}
          model={model}
          rebased={rebased}
          onSaved={onSaved}
          onBack={closeReview}
          onRebased={onRebased}
          onChange={draft.replace}
          onBusy={onReviewBusy}
        />
      )}
    </div>
  );
}
