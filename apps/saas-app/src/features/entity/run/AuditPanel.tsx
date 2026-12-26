import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, Segmented, Select, Tag, Typography } from 'antd';
import { CopyOutlined } from '@ant-design/icons';
import type { AuditEvent } from '../../../api/instances';
import { secondText, utcText } from '../../../components/time';
import { listed, pathOf, stepText, transactionOf, type Run } from '../lib/audit';
import { formatJson, type Json } from '../lib/json';
import type { Version } from '../lib/versions';
import './run.css';

export type Severity = AuditEvent['severity'];
export type Scope = 'version' | 'all';

/** Names one step, also where cyoda-go gave no eventId: transaction id and place in the run. */
export interface StepRef {
  transactionId: string;
  index: number;
}

export interface AuditPanelProps {
  scope: Scope;
  onScope(scope: Scope): void;
  severity: Severity | 'ALL';
  onSeverity(severity: Severity | 'ALL'): void;
  /** Those of the scope, oldest first. */
  runs: Run[];
  /** For this version: the runs without a version that followed it. */
  later: Run[];
  /** The step that is open. */
  chosen?: StepRef;
  onChoose(step: StepRef | undefined): void;
  onOpenVersion(transactionId: string): void;
  onCopy(text: string): void;
  loading: boolean;
  failed: boolean;
  onRetry(): void;
  /** Older events are not loaded. */
  cut: boolean;
}

const SEVERITIES: Severity[] = ['DEBUG', 'INFO', 'WARN', 'ERROR'];
const TAG_COLOURS: Partial<Record<Severity, string>> = { ERROR: 'error', WARN: 'warning' };
/** Runs drawn at first, and added at a time. */
const RUNS = 50;
const SHORT_ID = 8;

const timeOf = (run: Run) => run.versions[0]?.time ?? run.steps[0]?.utcTime ?? '';
const scheduledText = (ms: number) => secondText(new Date(ms).toISOString());

interface StepProps {
  event: AuditEvent;
  open: boolean;
  /** The time of its run, as shown. */
  runTime: string;
  onToggle(): void;
  onCopy(text: string): void;
}

/** One step: a button that opens what cyoda-go recorded. */
function Step({ event, open, runTime, onToggle, onCopy }: StepProps) {
  const id = useId();
  const { what, why } = stepText(event, scheduledText);
  const time = secondText(event.utcTime);
  const data = open && event.data !== undefined ? formatJson(event.data as Json) : undefined;
  return (
    <li className={`entity-audit__step${event.eventType === 'TRANSITION_MAKE' ? ' entity-audit__step--made' : ''}`}>
      <button type="button" className="entity-audit__toggle" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle}>
        <span className="entity-audit__what">{what}</span>
        {event.severity !== 'INFO' && <Tag color={TAG_COLOURS[event.severity]}>{event.severity}</Tag>}
        {time !== runTime && <span className="entity-audit__sub">{time}</span>}
        {why !== undefined && <span className="entity-audit__why">{why}</span>}
      </button>
      {open && (
        <div id={id} className="entity-audit__details">
          <div className="entity-audit__facts">
            {event.eventType !== undefined && <code>{event.eventType}</code>}
            {event.actor?.name !== undefined && <span className="entity-audit__sub">{event.actor.name}</span>}
            {data !== undefined && (
              <Button size="small" onClick={() => onCopy(data)}>
                Copy data
              </Button>
            )}
          </div>
          {data === undefined ? (
            <span className="entity-audit__sub">This event has no data.</span>
          ) : (
            <pre className="entity-audit__data">{data}</pre>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * What the state machine did, step by step: for the version shown, or for every version of the entity. It draws
 * and asks; which steps there are and which one is open is the caller's.
 */
export function AuditPanel(props: AuditPanelProps) {
  const { scope, severity, runs, later, chosen, onChoose, onOpenVersion, onCopy, loading, failed, cut } = props;
  const titleId = useId();
  const all = scope === 'all';

  // How many of the newest runs are drawn. One that has the open step, or is to get the focus, is always among them.
  const [count, setCount] = useState(RUNS);
  const headings = useRef(new Map<string, HTMLHeadingElement>());
  const [focusOn, setFocusOn] = useState<string>();
  const start = useMemo(() => {
    let first = Math.max(0, runs.length - count);
    for (const id of [chosen?.transactionId, focusOn]) {
      const at = id === undefined ? -1 : runs.findIndex((run) => run.transactionId === id);
      if (at >= 0) first = Math.min(first, at);
    }
    return first;
  }, [runs, count, chosen, focusOn]);
  useEffect(() => {
    const heading = focusOn === undefined || !all ? undefined : headings.current.get(focusOn);
    if (!heading) return;
    heading.focus();
    // It stays drawn once the focus moves on.
    setCount((now) => Math.max(now, runs.length - start));
    setFocusOn(undefined);
  }, [focusOn, all, runs, start]);
  const older = Math.min(RUNS, start);
  const showOlder = () => {
    setCount(runs.length - start + RUNS);
    // The last time, the button goes: the focus goes to the first of what it showed.
    if (start <= RUNS) setFocusOn(runs[0].transactionId);
  };

  const versionsKnown = runs.some((run) => run.versions.length > 0);
  const oldestLoaded = runs.findIndex((run) => run.steps.length > 0);
  const laterEvents = later.reduce((sum, run) => sum + run.steps.length, 0);

  /** `text`, which leads to the version among all versions. */
  const versionLink = (version: Version, text: string) => {
    const opens = version.transactionId;
    if (!all || opens === undefined) return text;
    return (
      <Button type="link" className="entity-audit__version" aria-label={`Version ${version.number}`} onClick={() => onOpenVersion(opens)}>
        {text}
      </Button>
    );
  };
  const headingOf = ({ versions }: Run) => {
    if (versions.length === 0) return versionsKnown ? 'No new version' : all ? 'Version not known' : 'This version';
    if (versions.length > 1) {
      return (
        <>
          {'Versions '}
          {versions.map((version, i) => (
            <Fragment key={version.number}>
              {i > 0 && (i === versions.length - 1 ? ' and ' : ', ')}
              {versionLink(version, String(version.number))}
            </Fragment>
          ))}
        </>
      );
    }
    const [version] = versions;
    return version.kind === 'deleted' ? `Version ${version.number}, deleted` : versionLink(version, `Version ${version.number}`);
  };
  /** The transactions of a run: of each version it saved, or its own. */
  const transactionsOf = (run: Run) => {
    const several = run.versions.length > 1;
    const made = several ? run.versions : [undefined];
    return made.map((version) => ({
      id: (version && transactionOf(version)) ?? run.transactionId,
      copy: version ? `Copy transaction id of version ${version.number}` : 'Copy transaction id',
    }));
  };

  const drawRun = (run: Run, index: number) => {
    const time = timeOf(run);
    const runTime = secondText(time);
    const person = run.versions.length > 0 ? run.versions[0].person : run.steps[0]?.actor?.name;
    const id = run.transactionId;
    // The places are those in the run, whatever the filter leaves.
    const steps = run.steps.map((event, place) => ({ event, place })).filter(({ event }) => severity === 'ALL' || event.severity === severity);
    let none: string | undefined;
    if (run.steps.length === 0) {
      none = all && cut && index < oldestLoaded ? 'The events of this version are not loaded.' : 'cyoda-go has no events for this version.';
    } else if (steps.length === 0) none = 'No events of this severity.';
    return (
      <section key={id === '' ? `run-${index}` : id} className="entity-audit__run">
        <div className="entity-audit__heading">
          <h3
            tabIndex={-1}
            ref={(element) => {
              if (element) headings.current.set(id, element);
              else headings.current.delete(id);
            }}
          >
            {headingOf(run)}
          </h3>
          {time !== '' && <span title={utcText(time)}>{runTime}</span>}
          {person !== undefined && <span>{person}</span>}
          {transactionsOf(run).map(
            (transaction) =>
              transaction.id !== '' && (
                <span key={transaction.id} className="entity-audit__transaction">
                  <code title={transaction.id}>{transaction.id.slice(0, SHORT_ID)}</code>
                  <Button
                    type="text"
                    size="small"
                    icon={<CopyOutlined aria-hidden="true" />}
                    aria-label={transaction.copy}
                    title={transaction.copy}
                    onClick={() => onCopy(transaction.id)}
                  />
                </span>
              ),
          )}
        </div>
        {run.versions.length > 1 && (
          <p className="entity-audit__note">{`This run saved the entity more than once: versions ${listed(run.versions.map((v) => v.number))}.`}</p>
        )}
        {pathOf(run.steps).kind === 'uncertain' && (
          <p className="entity-audit__note">cyoda-go does not give the order of these steps for certain.</p>
        )}
        {none !== undefined && <p className="entity-audit__note">{none}</p>}
        {steps.length > 0 && (
          <ol className="entity-audit__steps">
            {steps.map(({ event, place }) => {
              const open = chosen?.transactionId === id && chosen.index === place;
              return (
                <Step
                  key={event.eventId ?? place}
                  event={event}
                  open={open}
                  runTime={runTime}
                  onToggle={() => onChoose(open ? undefined : { transactionId: id, index: place })}
                  onCopy={onCopy}
                />
              );
            })}
          </ol>
        )}
      </section>
    );
  };

  let body: React.ReactNode;
  if (loading) body = <Typography.Text>Loading…</Typography.Text>;
  else if (failed) {
    body = (
      <div role="alert">
        The events could not be loaded.{' '}
        <Button size="small" onClick={props.onRetry}>
          Try again
        </Button>
      </div>
    );
  } else {
    body = (
      <>
        {all && cut && <p className="entity-audit__note">Older events are not shown.</p>}
        {all && older > 0 && (
          <Button size="small" onClick={showOlder}>
            {`Show ${older} older`}
          </Button>
        )}
        {(all ? runs.slice(start) : runs).map((run, i) => drawRun(run, all ? start + i : i))}
        {!all && laterEvents > 0 && (
          <Button
            size="small"
            className="entity-audit__later"
            onClick={() => {
              setFocusOn(later[0].transactionId);
              props.onScope('all');
            }}
          >
            {`${laterEvents} later ${laterEvents === 1 ? 'event' : 'events'} without a new version`}
          </Button>
        )}
      </>
    );
  }

  return (
    <section className="entity-audit" aria-labelledby={titleId}>
      <h2 id={titleId} tabIndex={-1}>
        State machine audit
      </h2>
      <div className="entity-audit__bar">
        <Segmented
          size="small"
          aria-label="Events of"
          value={scope}
          onChange={(value) => props.onScope(value as Scope)}
          options={[
            { label: 'This version', value: 'version' },
            { label: 'All versions', value: 'all' },
          ]}
        />
        <Select
          size="small"
          aria-label="Severity"
          value={severity}
          onChange={(value) => props.onSeverity(value)}
          className="entity-audit__severity"
          options={[{ value: 'ALL', label: 'All severities' }, ...SEVERITIES.map((s) => ({ value: s, label: s }))]}
        />
      </div>
      <div className="entity-audit__list">{body}</div>
      <p className="entity-audit__foot">cyoda-go does not keep the events of most failed attempts.</p>
    </section>
  );
}
