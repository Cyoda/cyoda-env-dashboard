import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, Dropdown, Modal, type MenuProps } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ModelRef, WorkflowDoc } from '../../../api/workflows/workflowDocTypes';
import { offersOf } from '../lib/transitions';
import { OffButton } from '../OffButton';
import { transitionNamesQuery, workflowsQuery } from '../useEntity';
import { OutcomeView } from './OutcomeView';
import { useOutcome, type Latest, type OutcomeWords } from './useOutcome';
import { useSave, type SaveResult } from './useSave';
import './review.css';

export interface TransitionsProps {
  entityId: string;
  /** The entity's own model; its workflows tell where the transitions lead. */
  modelRef?: ModelRef;
  /** The latest version: what a transition sends, unchanged. */
  latest?: Latest;
  /** Off; the reason, when there is one to tell. */
  off?: { reason?: string };
  /** Fired: the new version, and the one it was fired on. */
  onFired(transactionId: string, before: string): void;
}

const wordsFor = (name: string): OutcomeWords => ({
  partly: 'Part of this transition may be in it.',
  unknown: `It is not known whether ${name} fired.`,
  again: 'You can fire it again.',
});

/** Where the transition leads from the state, when the workflows agree on it. */
function targetOf(name: string, state: string | undefined, workflows: WorkflowDoc[] | undefined): string | undefined {
  if (state === undefined || workflows === undefined) return undefined;
  return offersOf([name], state, workflows)[0]?.to;
}

interface QuestionProps {
  entityId: string;
  modelRef: ModelRef;
  name: string;
  loaded: Latest;
  workflows?: WorkflowDoc[];
  onClose(): void;
  onFired(transactionId: string, before: string): void;
  /** Ask again, on the newest version. */
  onLoaded(latest: Latest): void;
}

/** "Fire Cancel?", naming both states. It shows each outcome and never sends again by itself. */
function Question({ entityId, modelRef, name, loaded, workflows, onClose, onFired, onLoaded }: QuestionProps) {
  const client = useQueryClient();
  const save = useSave(entityId, modelRef);
  const { live, outcome, setOutcome, checked, latestFailed, clear, check, loadLatest, unknownUnchecked, behindText } = useOutcome(entityId);
  const words = useMemo(() => wordsFor(name), [name]);
  const to = targetOf(name, loaded.state, workflows);
  const titleId = useId();
  // A ref, set at once, makes a second click or Enter do nothing.
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  // After loading the newest version: whether the transition is still offered on it.
  const [checkingNames, setCheckingNames] = useState(false);
  // The first control takes the focus from the button that goes away.
  const keepRef = useRef<HTMLButtonElement>(null);

  const result = outcome?.result;
  const gone =
    (result?.kind === 'not sent' && result.reason === 'transition gone') ||
    (result?.kind === 'refused' && result.code === 'TRANSITION_NOT_FOUND');
  let fireOff: string | undefined;
  if (busy) fireOff = 'Firing…';
  else if (behindText !== undefined) fireOff = behindText;
  else if (checkingNames) fireOff = `Checking whether ${name} is still offered…`;
  else if (gone) fireOff = `${name} is no longer offered.`;
  else if (unknownUnchecked) fireOff = 'Check first whether it fired.';

  const onFire = async () => {
    if (sending.current || fireOff !== undefined) return;
    sending.current = true;
    setBusy(true);
    clear();
    let result: SaveResult;
    try {
      result = await save({ data: loaded.data, loaded: loaded.transactionId, transition: name, changesModel: false });
    } catch (error) {
      result = { kind: 'unknown', detail: error instanceof Error ? error.message : undefined };
    }
    if (!live.current) return;
    if (result.kind === 'saved') {
      // Stays set: the question closes.
      onFired(result.transactionId, loaded.transactionId);
      return;
    }
    sending.current = false;
    setBusy(false);
    setOutcome({ result, transition: name });
    if (result.kind === 'refused' && result.code === 'TRANSITION_NOT_FOUND') {
      void client.invalidateQueries({ queryKey: transitionNamesQuery(entityId, loaded.transactionId).queryKey });
    }
  };

  // The newest version, and whether the transition is still offered on it.
  const againstLatest = async () => {
    const latest = await loadLatest();
    if (latest === undefined || !live.current) return;
    setCheckingNames(true);
    onLoaded(latest);
    keepRef.current?.focus();
    try {
      const names = await client.fetchQuery(transitionNamesQuery(entityId, latest.transactionId));
      if (live.current && !names.includes(name)) setOutcome({ result: { kind: 'not sent', reason: 'transition gone' }, transition: name });
    } catch {
      // Not known: cyoda-go refuses the transition if it is not there.
    } finally {
      if (live.current) setCheckingNames(false);
    }
  };

  const state = loaded.state;
  return (
    <Modal
      open
      title={<span id={titleId}>{`Fire ${name}?`}</span>}
      aria-labelledby={titleId}
      maskClosable={false}
      keyboard={!busy}
      closable={!busy}
      onCancel={() => {
        if (!sending.current) onClose();
      }}
      footer={
        <div className="entity-review__buttons">
          <Button ref={keepRef} disabled={busy} onClick={onClose}>
            {state ? `Keep as ${state}` : 'Keep the state'}
          </Button>
          <OffButton label={`Fire ${name}`} primary off={fireOff !== undefined} reason={fireOff} onClick={() => void onFire()} />
        </div>
      }
    >
      <div className="entity-review">
        <p>
          {to !== undefined && state ? `The state goes from ${state} to ${to}.` : 'The workflow decides the next state.'} The data
          stays as it is, unless the workflow changes it.
        </p>
        <OutcomeView
          outcome={outcome}
          checked={checked}
          latestFailed={latestFailed}
          words={words}
          onReviewAgainst={() => void againstLatest()}
          onRetry={() => void onFire()}
          onCheck={() => void check(loaded.transactionId, loaded.data, (fired) => onFired(fired, loaded.transactionId))}
        />
      </div>
    </Modal>
  );
}

/**
 * Transitions: a menu of the manual transitions cyoda-go offers on the latest
 * version, each fired after a question naming both states. Firing sends the
 * data as loaded, with If-Match.
 */
export function Transitions({ entityId, modelRef, latest, off, onFired }: TransitionsProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  // Loaded once the menu is first opened.
  const [wanted, setWanted] = useState(false);
  const [asking, setAsking] = useState<{ name: string; loaded: Latest }>();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [focusBack, setFocusBack] = useState(false);
  useEffect(() => {
    if (!focusBack) return;
    buttonRef.current?.focus();
    setFocusBack(false);
  }, [focusBack]);

  const tx = latest?.transactionId;
  const usable = off === undefined && latest !== undefined && modelRef !== undefined;
  // Off without a reason from the page: the entity or its model is not there yet, or could not be loaded.
  let reason = off?.reason;
  if (reason === undefined && off === undefined) {
    if (latest === undefined) reason = 'The latest version is not loaded.';
    else if (modelRef === undefined) reason = 'Without the model of this entity, its transitions are not known.';
  }
  const names = useQuery({ ...transitionNamesQuery(entityId, tx), enabled: wanted && usable });
  const workflows = useQuery({
    ...workflowsQuery(modelRef ?? { entityName: '', modelVersion: 0 }),
    enabled: (wanted || asking !== undefined) && modelRef !== undefined,
  });
  const state = latest?.state;
  const offers = useMemo(
    () => (names.data && workflows.data ? offersOf(names.data, state ?? '', workflows.data) : undefined),
    [names.data, workflows.data, state],
  );

  let items: MenuProps['items'];
  if (names.isError || workflows.isError) {
    items = [
      { key: 'failed', label: 'The transitions could not be loaded.', disabled: true },
      { key: 'retry', label: 'Try again' },
    ];
  } else if (offers === undefined) {
    items = [{ key: 'loading', label: 'Loading the transitions…', disabled: true }];
  } else if (offers.length === 0) {
    items = [{ key: 'none', label: `No manual transition leads out of ${state ?? 'this state'}.`, disabled: true }];
  } else {
    items = offers.map((offer) => ({
      key: `offer:${offer.name}`,
      label: (
        <span>
          {offer.name}
          {offer.to !== undefined && (
            <>
              {' '}
              <span className="entity-review__sub">{`to ${offer.to}`}</span>
            </>
          )}
        </span>
      ),
    }));
  }

  const onMenu: MenuProps['onClick'] = ({ key }) => {
    if (key === 'retry') {
      if (names.isError) void names.refetch();
      if (workflows.isError) void workflows.refetch();
      return;
    }
    if (!key.startsWith('offer:') || latest === undefined) return;
    setMenuOpen(false);
    setAsking({ name: key.slice('offer:'.length), loaded: latest });
  };

  const close = () => {
    setAsking(undefined);
    setFocusBack(true);
  };

  return (
    <>
      {usable ? (
        <Dropdown
          trigger={['click']}
          open={menuOpen}
          onOpenChange={(open, info) => {
            // An item closes the menu itself: Try again keeps it open.
            if (info.source === 'trigger') setMenuOpen(open);
            if (open) setWanted(true);
          }}
          menu={{ items, onClick: onMenu }}
        >
          <Button ref={buttonRef}>
            Transitions<span aria-hidden="true"> ▾</span>
          </Button>
        </Dropdown>
      ) : (
        <OffButton label="Transitions" off reason={reason} onClick={() => undefined} />
      )}
      {asking && modelRef && (
        <Question
          entityId={entityId}
          modelRef={modelRef}
          name={asking.name}
          loaded={asking.loaded}
          workflows={workflows.data}
          onClose={close}
          onFired={(fired, before) => {
            setAsking(undefined);
            setFocusBack(true);
            onFired(fired, before);
          }}
          onLoaded={(next) => setAsking((now) => (now ? { ...now, loaded: next } : now))}
        />
      )}
    </>
  );
}
