import type { ReactNode } from 'react';
import { Button } from 'antd';
import type { Version } from '../lib/versions';
import { refusalText, savedSince, type Checked, type Outcome, type OutcomeWords } from './useOutcome';

const withKept = (text: string, words: OutcomeWords) => (words.kept === undefined ? text : `${text} ${words.kept}`);

export interface OutcomeViewProps {
  outcome: Outcome;
  checked?: Checked;
  latestFailed: boolean;
  /** Said after the outcome, e.g. what changed in the model. */
  note?: string;
  words: OutcomeWords;
  /** The refusal is shown at the change it names, not here. */
  refusalPlaced?: boolean;
  onReviewAgainst(): void;
  onRetry(): void;
  onCheck(): void;
}

/** What came of a save: errors as an alert, the rest as a status. It never sends again by itself. */
export function OutcomeView(props: OutcomeViewProps) {
  const { outcome, checked, latestFailed, note, words, refusalPlaced = false, onReviewAgainst, onRetry, onCheck } = props;
  const reviewButton = (against: Version | undefined) => (
    <Button size="small" onClick={onReviewAgainst}>
      {against === undefined ? 'Review against the newest version' : `Review against version ${against.number}`}
    </Button>
  );

  let alert: ReactNode = null;
  let status: ReactNode = null;
  const result = outcome?.result;
  if (result?.kind === 'refused' && !refusalPlaced) {
    alert = <p>{refusalText(result, words)}</p>;
  } else if (result?.kind === 'stale') {
    alert = (
      <>
        <p>
          {withKept(savedSince(result.by), words)}
          {result.partly && ` ${words.partly}`}
        </p>
        {reviewButton(result.by)}
      </>
    );
  } else if (result?.kind === 'not sent') {
    if (result.reason === 'newer version') {
      alert = (
        <>
          <p>{withKept('Nothing was sent: there is a newer version than the one you opened.', words)}</p>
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
          <Button size="small" onClick={onRetry}>
            Try again
          </Button>
        </>
      );
    }
  } else if (result?.kind === 'unknown') {
    alert = (
      <>
        <p>{words.unknown}</p>
        {result.detail && <p>{result.detail}</p>}
        <Button size="small" loading={checked?.state === 'checking'} onClick={onCheck}>
          Check
        </Button>
      </>
    );
    if (checked?.state === 'failed') status = <p>The versions could not be loaded.</p>;
    else if (checked?.state === 'done' && checked.kind === 'none') status = <p>{`There is no newer version so far. ${words.again}`}</p>;
    else if (checked?.state === 'done' && checked.kind === 'mine') {
      status = (
        <>
          <p>{`Version ${checked.version.number} by you differs from what you sent. ${words.partly}`}</p>
          {reviewButton(checked.version)}
        </>
      );
    } else if (checked?.state === 'done' && checked.kind === 'other') {
      status = (
        <>
          <p>{withKept(savedSince(checked.version), words)}</p>
          {reviewButton(checked.version)}
        </>
      );
    }
  }

  return (
    <>
      <div role="alert" className="entity-review__outcome">
        {alert}
        {latestFailed && <p>The newest version could not be loaded.</p>}
      </div>
      <div role="status" className="entity-review__outcome">
        {status}
        {note !== undefined && <p>{note}</p>}
      </div>
    </>
  );
}
