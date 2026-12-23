import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Alert, Button, Checkbox, Modal, Radio, Typography, theme } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getInstancesGateway } from '../../../api/instances';
import { validateData } from '../../../api/models';
import { readStoredWorkflows } from '../../../api/workflows/HttpWorkflowGateway';
import type { ModelRef } from '../../../api/workflows/workflowDocTypes';
import { changesOf, compare, type Change } from '../lib/compare';
import { removeAt, setAt } from '../lib/draft';
import { formatJson, kindOf, sameValue, showValue, type Json } from '../lib/json';
import { parseMisfits, type Misfits } from '../lib/misfits';
import { modelChanges, uniqueKeysOf, type Model } from '../lib/model';
import { formatPath, getAt, isInside, type Path } from '../lib/path';
import type { Rebased } from '../lib/rebase';
import { offersOf } from '../lib/transitions';
import type { Version } from '../lib/versions';
import { clockText, dayKey, whenText } from '../timeline/format';
import { OffButton } from '../OffButton';
import { modelQuery } from '../useEntity';
import { useCheckSaved, useSave, type SaveResult, type SavedCheck } from './useSave';
import './review.css';

export interface ReviewProps {
  entityId: string;
  /** The version the edit started from: what the changes are compared with. */
  loaded: Json;
  /** Exactly what Save sends. */
  data: Json;
  /** The version of `loaded`: its transaction id goes as If-Match, its state is the one kept. Number 0: not known. */
  version: Version;
  modelRef: ModelRef;
  model: Model;
  /** The changes were moved onto a newer version: what overlapped and what could not be placed. */
  rebased?: Rebased;
  /** Saved. `modelNote`: what changed in the model, after a save that may change it. */
  onSaved(transactionId: string, modelNote?: string): void;
  onBack(): void;
  /** Move the changes onto this newer version. */
  onRebased(data: Json, transactionId: string): void;
  /** The data, with one overlapping change decided the other way. */
  onChange(data: Json): void;
}

const KEEP = '';
const WORD = { added: 'Added', removed: 'Removed', changed: 'Changed' } as const;

type Check =
  | { state: 'checking' }
  | { state: 'fits' }
  | { state: 'misfits'; misfits: Misfits }
  | { state: 'failed' };

type Outcome =
  | { result: Exclude<SaveResult, { kind: 'saved' }>; transition?: string; note?: string }
  | undefined;

type Checked = { state: 'checking' } | { state: 'failed' } | (SavedCheck & { state: 'done' });

/** "version 9", or "the newest version" when its number is not known. */
const versionName = (v: Version) => (v.number > 0 ? `version ${v.number}` : 'the newest version');
const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
const related = (a: Path, b: Path) => isInside(a, b) || isInside(b, a);
const isBox = (value: Json) => kindOf(value) === 'object' || kindOf(value) === 'list';

/** "10:31" today, "2 Dec 10:31" on another day. */
function atTime(time: string): string {
  return dayKey(time) === dayKey(new Date().toISOString()) ? clockText(time) : whenText(time);
}

/** "ada saved version 9 at 10:31, after you opened this one." */
function savedSince(version: Version | undefined): string {
  if (version === undefined) return 'Somebody saved this entity after you opened it.';
  return `${version.person ?? 'Somebody'} saved version ${version.number} at ${atTime(version.time)}, after you opened this one.`;
}

function Value({ value }: { value: Json | undefined }) {
  if (value === undefined) return <span className="entity-review__unset">not set</span>;
  if (isBox(value)) return <pre className="entity-review__value">{formatJson(value)}</pre>;
  return <code className="entity-review__value">{showValue(value)}</code>;
}

/** Both values of a change in full. */
function Values({ change }: { change: Change }) {
  if (change.kind === 'added') return <Value value={change.after} />;
  if (change.kind === 'removed') return <Value value={change.before} />;
  return (
    <>
      <Value value={change.before} />
      <span aria-hidden="true"> → </span>
      <span className="entity-page__sr">now </span>
      <Value value={change.after} />
    </>
  );
}

/** Every place inside a value, the value's own included, up to a limit. */
function placesIn(value: Json | undefined, path: Path, out: Path[], limit = 2000): Path[] {
  if (value === undefined || out.length >= limit) return out;
  out.push(path);
  const kind = kindOf(value);
  if (kind === 'object') {
    for (const [name, inner] of Object.entries(value as { [field: string]: Json })) placesIn(inner, [...path, name], out, limit);
  } else if (kind === 'list') {
    (value as Json[]).forEach((inner, i) => placesIn(inner, [...path, i], out, limit));
  }
  return out;
}

/** The unique keys a change touches: at its place, or inside the value it adds, removes or replaces. */
function keysOf(model: Model, change: Change): string[] {
  const keys = new Set<string>();
  const places = placesIn(change.after, change.path, placesIn(change.before, change.beforePath ?? change.path, []));
  for (const path of places) for (const key of uniqueKeysOf(model, path)) keys.add(key);
  return [...keys];
}

/**
 * Where a change of mine goes on their version, when it can be put there
 * exactly: a place with no list position, in an object both their version
 * and the data to send have.
 */
function placeOf(change: Change, theirs: Json, data: Json): Path | undefined {
  const target = change.kind === 'added' ? change.path : (change.beforePath ?? change.path);
  if (target.length === 0 || target.some((step) => typeof step === 'number')) return undefined;
  const isObject = (value: Json | undefined) => value !== undefined && kindOf(value) === 'object';
  const parent = target.slice(0, -1);
  return isObject(getAt(theirs, parent)) && isObject(getAt(data, parent)) ? target : undefined;
}

/**
 * The review before saving: every change with both values in full, whether
 * the data fits the model, and how to save. It shows each outcome of the save
 * and never sends again by itself.
 */
export function Review(props: ReviewProps) {
  const { entityId, loaded, data, version, model, rebased, onSaved, onBack, onRebased, onChange } = props;
  // The page may pass a new object for the same model on every render.
  const { entityName, modelVersion } = props.modelRef;
  const modelRef = useMemo(() => ({ entityName, modelVersion }), [entityName, modelVersion]);
  const { token } = theme.useToken();
  const client = useQueryClient();
  const save = useSave(entityId, modelRef);
  const checkSaved = useCheckSaved(entityId);
  const modelName = `${modelRef.entityName}.${modelRef.modelVersion}`;
  const tx = version.transactionId;
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const changes = useMemo(() => changesOf(compare(loaded, data)), [loaded, data]);

  // The data goes to validate whenever it changes.
  const [check, setCheck] = useState<Check>({ state: 'checking' });
  const [checkRound, setCheckRound] = useState(0);
  useEffect(() => {
    let current = true;
    setCheck({ state: 'checking' });
    validateData(modelRef, data).then(
      (answer) => {
        if (!current) return;
        setCheck(answer.fits ? { state: 'fits' } : { state: 'misfits', misfits: parseMisfits(answer.message) });
      },
      () => {
        if (current) setCheck({ state: 'failed' });
      },
    );
    return () => {
      current = false;
    };
  }, [data, modelRef, checkRound]);
  const [agreed, setAgreed] = useState(false);
  useEffect(() => setAgreed(false), [data]);

  // A misfit stands at the change it lies in, or that lies in it. Any other did not fit before the edit.
  const { atChange, before } = useMemo(() => {
    const at = new Map<Change, Misfits['placed']>();
    const rest: Misfits['placed'] = [];
    if (check.state === 'misfits') {
      for (const misfit of check.misfits.placed) {
        const change = changes.find((c) => c.kind !== 'removed' && related(misfit.path, c.path));
        if (change) at.set(change, [...(at.get(change) ?? []), misfit]);
        else rest.push(misfit);
      }
    }
    return { atChange: at, before: rest };
  }, [check, changes]);

  // What can be fired: the names cyoda-go gives, and where the workflows lead.
  const names = useQuery({
    queryKey: ['entity', entityId, 'transitions', tx],
    queryFn: () => getInstancesGateway().loadTransitionNames(entityId),
    staleTime: 0,
  });
  const workflows = useQuery({
    queryKey: ['entity', 'workflows', modelRef.entityName, modelRef.modelVersion],
    queryFn: () => readStoredWorkflows(modelRef),
    staleTime: 0,
  });
  const offersFailed = names.isError || workflows.isError;
  const offers = useMemo(
    () => (names.data && workflows.data ? offersOf(names.data, version.state ?? '', workflows.data) : []),
    [names.data, workflows.data, version.state],
  );
  const [how, setHow] = useState(KEEP);
  const transition = offers.some((o) => o.name === how) ? how : KEEP;
  const retryOffers = useCallback(() => {
    if (names.isError) void names.refetch();
    if (workflows.isError) void workflows.refetch();
  }, [names, workflows]);

  // Saving. A ref, set at once, makes a second click or Enter do nothing.
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const [checked, setChecked] = useState<Checked>();
  const [latestFailed, setLatestFailed] = useState(false);
  const [modelNote, setModelNote] = useState<string>();

  /** What changed in the model, from the one the review started with to the one cyoda-go has now. */
  const modelAfter = async (modelBefore: Model, started: number): Promise<string> => {
    const query = modelQuery(modelRef);
    try {
      const state = client.getQueryState<Model>(query.queryKey);
      const now =
        state?.status === 'success' && state.data !== undefined && state.dataUpdatedAt >= started
          ? state.data
          : await client.fetchQuery({ ...query, staleTime: 0 });
      const parts = modelChanges(modelBefore, now);
      return parts.length === 0 ? 'The model is unchanged.' : `The model changed: ${parts.map((p) => `${p}.`).join(' ')}`;
    } catch {
      return 'The model could not be loaded again, so it is not known whether it changed.';
    }
  };

  const unknownUnchecked = outcome?.result.kind === 'unknown' && !(checked?.state === 'done' && checked.kind === 'none');
  let saveOff: string | undefined;
  if (busy) saveOff = 'Saving…';
  else if (tx === undefined) saveOff = 'The version the edit started from is not known.';
  else if (changes.length === 0) saveOff = 'Nothing is changed.';
  else if (check.state === 'checking') saveOff = 'The data is being checked against the model.';
  else if (check.state === 'failed') saveOff = 'The data could not be checked against the model.';
  else if (check.state === 'misfits' && !agreed) saveOff = 'Tick "Save anyway, and let it change the model" first.';
  else if (unknownUnchecked) saveOff = 'Check first whether it was saved.';

  const onSave = async () => {
    if (sending.current || saveOff !== undefined || tx === undefined) return;
    sending.current = true;
    setBusy(true);
    setOutcome(undefined);
    setChecked(undefined);
    setLatestFailed(false);
    setModelNote(undefined);
    const changesModel = check.state === 'misfits';
    const modelBefore = model;
    const started = Date.now();
    const sent = transition === KEEP ? undefined : transition;
    let result: SaveResult;
    try {
      result = await save({ data, loaded: tx, transition: sent, changesModel });
    } catch (error) {
      result = { kind: 'unknown', detail: error instanceof Error ? error.message : undefined };
    }
    const note = changesModel && result.kind !== 'not sent' ? await modelAfter(modelBefore, started) : undefined;
    if (!live.current) return;
    if (result.kind === 'saved') {
      // Stays set: the review closes.
      onSaved(result.transactionId, note);
      return;
    }
    sending.current = false;
    setBusy(false);
    setModelNote(note);
    setOutcome({ result, transition: sent, note });
    const gone =
      (result.kind === 'not sent' && result.reason === 'transition gone') ||
      (result.kind === 'refused' && result.code === 'TRANSITION_NOT_FOUND');
    if (gone) {
      setHow(KEEP);
      void names.refetch();
    }
  };

  const reviewAgainstLatest = async () => {
    setLatestFailed(false);
    try {
      const latest = await getInstancesGateway().load(entityId, { muteErrors: true });
      const latestTx = latest.meta?.transactionId;
      if (latestTx === undefined) throw new Error('The newest version has no transaction id.');
      client.setQueryData(['entity', entityId, 'latest'], latest);
      if (!live.current) return;
      setOutcome(undefined);
      setChecked(undefined);
      onRebased((latest.data ?? {}) as Json, latestTx);
    } catch {
      if (live.current) setLatestFailed(true);
    }
  };

  const runCheck = async () => {
    if (tx === undefined) return;
    setChecked({ state: 'checking' });
    try {
      const found = await checkSaved(tx);
      if (live.current) setChecked({ state: 'done', ...found });
    } catch {
      if (live.current) setChecked({ state: 'failed' });
    }
  };

  // The refusal, at the change it names when there is one.
  const refusal = outcome?.result.kind === 'refused' ? outcome.result : undefined;
  const refusalPath = refusal?.path;
  const refusedAt = refusalPath === undefined ? undefined : changes.find((c) => related(refusalPath, c.path));
  const refusalText =
    refusal === undefined
      ? undefined
      : `${refusal.detail}${refusal.code === 'TRANSITION_NOT_FOUND' ? ' Your changes may have moved the entity to another workflow.' : ''}`;

  const reviewButton = (against: Version | undefined) => (
    <Button size="small" onClick={() => void reviewAgainstLatest()}>
      {against === undefined ? 'Review against the newest version' : `Review against version ${against.number}`}
    </Button>
  );

  // What the outcome says: errors as an alert, the rest as a status.
  let alert: ReactNode = null;
  let status: ReactNode = null;
  const result = outcome?.result;
  if (result?.kind === 'refused' && refusedAt === undefined) {
    alert = <p>{refusalText}</p>;
  } else if (result?.kind === 'stale') {
    alert = (
      <>
        <p>
          {`${savedSince(result.by)} Your changes are kept.`}
          {result.partly && ' Part of your save may be in it.'}
        </p>
        {reviewButton(result.by)}
      </>
    );
  } else if (result?.kind === 'not sent') {
    if (result.reason === 'newer version') {
      alert = (
        <>
          <p>Nothing was sent: there is a newer version than the one you opened. Your changes are kept.</p>
          {reviewButton(undefined)}
        </>
      );
    } else if (result.reason === 'transition gone') {
      alert = <p>{`Nothing was sent: ${outcome?.transition ?? 'the transition'} is no longer offered. Choose again.`}</p>;
    } else if (result.reason === 'check failed') {
      alert = (
        <>
          <p>Nothing was sent: the check before saving failed.</p>
          {result.detail && <p>{result.detail}</p>}
          <Button size="small" onClick={() => void onSave()}>
            Try again
          </Button>
        </>
      );
    }
  } else if (result?.kind === 'unknown') {
    alert = (
      <>
        <p>It is not known whether this was saved.</p>
        {result.detail && <p>{result.detail}</p>}
        <Button size="small" loading={checked?.state === 'checking'} onClick={() => void runCheck()}>
          Check
        </Button>
      </>
    );
    if (checked?.state === 'failed') status = <p>The versions could not be loaded.</p>;
    else if (checked?.state === 'done' && checked.kind === 'none') status = <p>There is no newer version so far. You can save again.</p>;
    else if (checked?.state === 'done' && checked.kind === 'mine') {
      const { version: found } = checked;
      status = (
        <>
          <p>{`There is a newer version by you: version ${found.number}, saved at ${atTime(found.time)}. It is likely this save.`}</p>
          <Button size="small" onClick={() => found.transactionId !== undefined && onSaved(found.transactionId, outcome?.note)}>
            {`Show version ${found.number}`}
          </Button>
        </>
      );
    } else if (checked?.state === 'done' && checked.kind === 'other') {
      status = (
        <>
          <p>{`${savedSince(checked.version)} Your changes are kept.`}</p>
          {reviewButton(checked.version)}
        </>
      );
    }
  }
  const latestProblem = latestFailed ? <p>The newest version could not be loaded.</p> : null;

  // After a rebase: mine where they changed the same place, theirs by default, and what to redo.
  const overlapping = useMemo(
    () => (rebased?.overlapping ?? []).map((c) => ({ change: c, at: placeOf(c, loaded, data) })),
    [rebased, loaded, data],
  );
  const redo = useMemo(
    () => [...(rebased?.unplaced ?? []), ...overlapping.filter((o) => o.at === undefined).map((o) => o.change)],
    [rebased, overlapping],
  );
  const chooseMine = (change: Change, at: Path, mine: boolean) => {
    const value = mine ? (change.kind === 'removed' ? undefined : change.after) : getAt(loaded, at);
    onChange(value === undefined ? removeAt(data, at) : setAt(data, at, value));
  };

  const titleId = useId();
  const colours = {
    '--entity-review-line': token.colorBorderSecondary,
    '--entity-review-sub': token.colorTextSecondary,
    '--entity-review-mono': token.fontFamilyCode,
    '--entity-review-radius': `${token.borderRadius}px`,
  } as CSSProperties;

  return (
    <Modal
      open
      title={<span id={titleId}>{changes.length === 0 ? 'No changes to save' : `${plural(changes.length, 'change')} to save`}</span>}
      aria-labelledby={titleId}
      width={720}
      maskClosable={false}
      keyboard={!busy}
      closable={!busy}
      onCancel={() => {
        if (!sending.current) onBack();
      }}
      footer={
        <div className="entity-review__buttons">
          <Button disabled={busy} onClick={onBack}>
            Back to editing
          </Button>
          <OffButton label="Save" primary off={saveOff !== undefined} reason={saveOff} onClick={() => void onSave()} />
        </div>
      }
    >
      <div className="entity-review" style={colours}>
        {rebased && (
          <div role="status" className="entity-review__part">
            <p>{`Your changes are on ${versionName(version)} now. Check them before you save.`}</p>
          </div>
        )}
        {changes.length > 0 && (
          <ul className="entity-review__changes" aria-label="Changes" tabIndex={0}>
            {changes.map((change) => {
              const path = change.path;
              const keys = keysOf(model, change);
              return (
                <li key={`${change.kind}${formatPath(path)}`} className="entity-review__change">
                  <div>
                    <span className="entity-review__kind">{WORD[change.kind]}</span> <code>{formatPath(path)}</code>
                  </div>
                  <div className="entity-review__values">
                    <Values change={change} />
                  </div>
                  {keys.length > 0 && (
                    <p className="entity-review__note">
                      {`Part of the unique key${keys.length > 1 ? 's' : ''} ${keys.join(', ')}. The save fails if another entity has this value.`}
                    </p>
                  )}
                  {(atChange.get(change) ?? []).map((misfit) => (
                    <p key={formatPath(misfit.path)} className="entity-review__note">
                      {misfit.path.length !== path.length && <code>{formatPath(misfit.path)}</code>} {misfit.message}
                    </p>
                  ))}
                  {refusedAt === change && (
                    <p role="alert" className="entity-review__note entity-review__refused">
                      {refusalText}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {overlapping.some((o) => o.at !== undefined) && (
          <section className="entity-review__part" aria-label={`Changed in ${versionName(version)} as well`}>
            <Typography.Text strong>{`Changed in ${versionName(version)} as well. Choose which value to keep:`}</Typography.Text>
            {overlapping.map(({ change, at }) => {
              if (at === undefined) return null;
              const theirs = getAt(loaded, at);
              const now = getAt(data, at);
              const mine = change.kind === 'removed' ? undefined : change.after;
              const mineChosen = mine === undefined ? now === undefined : now !== undefined && sameValue(now, mine);
              const label = formatPath(at);
              return (
                <div key={label} className="entity-review__choice">
                  <code id={`${titleId}-${label}`}>{label}</code>
                  <div role="radiogroup" aria-labelledby={`${titleId}-${label}`}>
                    <Radio.Group
                      name={`${titleId}-${label}`}
                      value={mineChosen ? 'mine' : 'theirs'}
                      onChange={(e) => chooseMine(change, at, e.target.value === 'mine')}
                    >
                      <Radio value="theirs">{`Theirs: ${theirs === undefined ? 'not set' : showValue(theirs)}`}</Radio>
                      <Radio value="mine">{`Mine: ${mine === undefined ? 'not set' : showValue(mine)}`}</Radio>
                    </Radio.Group>
                  </div>
                </div>
              );
            })}
          </section>
        )}
        {redo.length > 0 && (
          <section className="entity-review__part" aria-label="Redo these in the editor">
            <Typography.Text strong>{`These changes could not be placed on ${versionName(version)}. Redo these in the editor:`}</Typography.Text>
            <ul>
              {redo.map((change) => (
                <li key={`${change.kind}${formatPath(change.path)}`}>
                  <code>{formatPath(change.path)}</code> {change.kind === 'removed' ? 'removed' : <Value value={change.after} />}
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="entity-review__part">
          {check.state === 'checking' && <p className="entity-review__sub">Checking the data against the model…</p>}
          {check.state === 'fits' && <p>The data fits the model.</p>}
          {check.state === 'failed' && (
            <Alert
              role="alert"
              type="error"
              message="The model could not be asked whether the data fits."
              action={
                <Button size="small" onClick={() => setCheckRound((n) => n + 1)}>
                  Try again
                </Button>
              }
            />
          )}
          {check.state === 'misfits' && (
            <Alert
              role="none"
              type="warning"
              message={<strong>{`This data does not fit the model of ${modelName}.`}</strong>}
              description={
                <>
                  <p>{`Either cyoda-go refuses the save, or it changes the model for every ${modelName}, if the model allows that. The model change stays even if the save itself fails.`}</p>
                  {check.misfits.rest !== undefined && <p className="entity-review__rest">{check.misfits.rest}</p>}
                  <Checkbox checked={agreed} onChange={(e) => setAgreed(e.target.checked)}>
                    Save anyway, and let it change the model
                  </Checkbox>
                </>
              }
            />
          )}
          {before.length > 0 && (
            <section className="entity-review__part" aria-label="Did not fit before you edited">
              <Typography.Text strong>Did not fit before you edited</Typography.Text>
              <ul>
                {before.map((misfit) => (
                  <li key={formatPath(misfit.path)}>
                    <code>{formatPath(misfit.path)}</code> {misfit.message}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <fieldset className="entity-review__part entity-review__how">
          <legend>How to save</legend>
          <Radio.Group name={`${titleId}-how`} value={transition} onChange={(e) => setHow(e.target.value as string)}>
            <Radio value={KEEP}>{version.state ? `Keep the state ${version.state}` : 'Keep the state'}</Radio>
            <p className="entity-review__sub entity-review__hint">Automatic transitions may still run after the save.</p>
            {offers.map((offer) => (
              <Radio key={offer.name} value={offer.name}>
                {offer.to === undefined ? offer.name : `${offer.name}, to ${offer.to}`}
              </Radio>
            ))}
          </Radio.Group>
          {offersFailed ? (
            <p>
              The transitions could not be loaded.{' '}
              <Button size="small" onClick={retryOffers}>
                Try again
              </Button>
            </p>
          ) : (
            (names.isLoading || workflows.isLoading) && <p className="entity-review__sub">Loading the transitions…</p>
          )}
        </fieldset>
        <p className="entity-review__sub">
          If someone saved this entity after you opened it, nothing is overwritten. You are told, and your changes stay here.
        </p>
        <div role="alert" className="entity-review__outcome">
          {alert}
          {latestProblem}
        </div>
        <div role="status" className="entity-review__outcome">
          {status}
          {modelNote !== undefined && <p>{modelNote}</p>}
        </div>
      </div>
    </Modal>
  );
}
