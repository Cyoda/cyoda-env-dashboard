import { useMemo, useState, type Ref } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { AuditEvent } from '../../../api/instances';
import type { ModelRef } from '../../../api/workflows/workflowDocTypes';
import { laterRuns, mayBePart, pathOf, runsOf, stateAfter, transactionOf, type Run, type RunPath } from '../lib/audit';
import { dataOf, text, type Version } from '../lib/versions';
import { AuditPanel, type Scope, type Severity, type StepRef } from './AuditPanel';
import { RunDiagram } from './RunDiagram';
import type { Mark } from './runOverlays';
import { useRunEvents } from './useRunEvents';
import { useRunWorkflow } from './useRunWorkflow';
import './run.css';

export interface WorkflowViewProps {
  entityId: string;
  modelRef?: ModelRef;
  /** The entity is loaded: without `modelRef`, it names no model. */
  refKnown: boolean;
  /** Oldest first, the deletion included. */
  versions: Version[];
  /** Transaction id of the version shown. */
  shown?: string;
  /** The state of the version shown, as the entity itself says. */
  state?: string;
  /** The version shown is the last one of a deleted entity. */
  deleted: boolean;
  /** Of the whole entity, newest first. */
  events: UseQueryResult<AuditEvent[]>;
  /** Older events than those are not loaded. */
  cut: boolean;
  onOpenVersion(transactionId: string): void;
  onCopy(text: string): void;
  /** Without the audit, the diagram shows the version shown, whatever was chosen in the audit. */
  auditShown: boolean;
  onHideAudit(): void;
  hideAuditRef?: Ref<HTMLButtonElement>;
}

const NO_PATH: RunPath = { kind: 'none' };
const NO_RUNS: Run[] = [];

const waiting = (query: UseQueryResult<AuditEvent[]>) => query.isPending && query.fetchStatus !== 'idle';

/** The states and transitions the steps name as the workflow's own. */
function namesIn(steps: AuditEvent[]): string[] {
  const names: (string | undefined)[] = [];
  for (const step of steps) {
    const data = dataOf(step);
    // One that was not found is what somebody asked for, not what the workflow had.
    if (step.eventType !== 'TRANSITION_NOT_FOUND') names.push(text(data.transition));
    names.push(text(data.sourceState), step.state, text(data.newState), text(data.state));
  }
  return names.filter((name): name is string => name !== undefined && name !== '');
}

/** The workflow of the version shown, with the path it took, next to what the state machine recorded. */
export function WorkflowView(props: WorkflowViewProps) {
  const { entityId, modelRef, refKnown, versions, shown, state, deleted, events, cut, auditShown } = props;
  const [scope, setScope] = useState<Scope>('version');
  const [severity, setSeverity] = useState<Severity | 'ALL'>('ALL');
  const [chosen, setChosen] = useState<StepRef>();
  // Another version closes the open step, before anything of it is drawn.
  const [chosenFor, setChosenFor] = useState(shown);
  if (shown !== chosenFor) {
    setChosenFor(shown);
    setChosen(undefined);
  }

  const runs = useMemo(() => runsOf(versions, events.data ?? []), [versions, events.data]);
  const known = shown === undefined ? undefined : runs.find((run) => run.versions.some((v) => v.transactionId === shown));
  const transaction = known?.transactionId ?? shown;
  const parts = known ? [...new Set(known.versions.map(transactionOf))] : [shown];
  const runEvents = useRunEvents(entityId, parts.filter((id): id is string => id !== undefined));
  const run = useMemo(
    (): Run => ({ transactionId: transaction ?? '', steps: [...(runEvents.data ?? [])].reverse(), versions: known?.versions ?? [] }),
    [transaction, runEvents.data, known],
  );
  const later = useMemo(() => (known ? laterRuns(runs, known) : NO_RUNS), [runs, known]);
  const workflow = useRunWorkflow({ ref: modelRef, refKnown, runEvents, events });

  const all = auditShown && scope === 'all';
  const drawn = useMemo(() => (all ? runs : [run]), [all, runs, run]);
  const step = auditShown && chosen && drawn.find((r) => r.transactionId === chosen.transactionId)?.steps[chosen.index];
  const chosenState = step ? stateAfter(step) : undefined;
  // The events say where a run ended: where the version was, only when it is the only one.
  const versionState = state ?? (known?.versions.length === 1 ? known.versions[0].state : undefined);
  const mark = useMemo((): Mark | undefined => {
    if (chosenState !== undefined) return { state: chosenState, why: 'step' };
    return versionState === undefined ? undefined : { state: versionState, why: deleted ? 'deleted' : 'version' };
  }, [chosenState, versionState, deleted]);
  const path = useMemo(() => (all ? NO_PATH : pathOf(run.steps)), [all, run]);
  const named = useMemo(() => namesIn(run.steps), [run]);

  const partial = (cut || (events.isError && events.data === undefined)) && mayBePart(runs, known, run.steps);

  const source = all ? events : runEvents;
  return (
    <div className={`entity-run${auditShown ? '' : ' entity-run--alone'}`}>
      <div className="entity-run__diagram">
        <RunDiagram modelRef={modelRef} workflow={workflow} path={path} mark={mark} named={named} room={auditShown ? 'beside the audit' : 'alone'} />
      </div>
      {auditShown && (
        <AuditPanel
          scope={scope}
          onScope={(next) => {
            setScope(next);
            setChosen(undefined);
          }}
          severity={severity}
          onSeverity={(next) => {
            setSeverity(next);
            if (next !== 'ALL' && (!step || step.severity !== next)) setChosen(undefined);
          }}
          runs={drawn}
          later={later}
          partial={!all && partial}
          chosen={chosen}
          onChoose={setChosen}
          onOpenVersion={props.onOpenVersion}
          onCopy={props.onCopy}
          loading={waiting(source) || (run.steps.length === 0 && waiting(events))}
          failed={source.isError && source.data === undefined}
          onRetry={() => void source.refetch()}
          cut={cut}
          onHide={props.onHideAudit}
          hideRef={props.hideAuditRef}
        />
      )}
    </div>
  );
}
