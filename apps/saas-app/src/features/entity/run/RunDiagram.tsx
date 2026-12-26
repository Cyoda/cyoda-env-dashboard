import { useMemo } from 'react';
import { Button, Typography } from 'antd';
import { Link } from 'react-router-dom';
import type { ModelRef, WorkflowDoc } from '../../../api/workflows/workflowDocTypes';
import { WorkflowDiagram } from '../../graph/LazyWorkflowDiagram';
import type { RunPath } from '../lib/audit';
import { runOverlays, type Mark } from './runOverlays';
import type { RunWorkflow } from './useRunWorkflow';

const { Text } = Typography;

const NOTICES = {
  guessed: 'The events of this entity do not name its workflow. This is a workflow of its model, which may not be the one the entity is in.',
  'guessed without events':
    'The events could not be loaded; this is the first active workflow of the model, which may not be the one it runs in.',
} as const;
const FAILED = {
  events: () => 'The events of this entity could not be loaded, so it is not known which workflow it runs in.',
  workflows: () => 'The workflows of this model could not be loaded.',
  workflow: (name = '') => `The workflow ${name} could not be loaded.`,
} as const;

export interface RunDiagramProps {
  modelRef?: ModelRef;
  workflow: RunWorkflow;
  path: RunPath;
  mark?: Mark;
  /** The states and transitions the shown steps name, to compare with the workflow. */
  named: string[];
}

/** Those of `names` that are neither a state nor a transition of the workflow, once each. */
function missingIn(doc: WorkflowDoc, names: string[]): string[] {
  const has = new Set<string>();
  for (const [state, { transitions }] of Object.entries(doc.states ?? {})) {
    has.add(state);
    for (const t of transitions ?? []) has.add(t.name);
  }
  return [...new Set(names)].filter((name) => !has.has(name));
}

/** The workflow of a run as a diagram: its path, and the mark on one state; or why there is none. */
export function RunDiagram({ modelRef, workflow, path, mark, named }: RunDiagramProps) {
  const doc = workflow.kind === 'ready' ? workflow.doc : undefined;
  const overlays = useMemo(() => runOverlays(Object.keys(doc?.states ?? {}), path, mark), [doc, path, mark]);
  // The state of a chosen step is said apart: the step may be of a version that ran in another workflow.
  const ofStep = mark?.why === 'step' ? mark.state : undefined;
  const missing = useMemo(
    () => (doc ? missingIn(doc, [...named, ...(mark && mark.why !== 'step' ? [mark.state] : []), ...(path.kind === 'path' ? path.states : [])]) : []),
    [doc, named, mark, path],
  );
  const stepMissing = doc !== undefined && ofStep !== undefined && !missing.includes(ofStep) && overlays[ofStep] === undefined;

  switch (workflow.kind) {
    case 'loading':
      return <Text>Loading…</Text>;
    case 'none':
      return <Text>This entity's model has no workflow.</Text>;
    case 'no model':
      return <Text>The entity names no model, so its workflow is not known.</Text>;
    case 'gone': {
      const params = modelRef && new URLSearchParams({ entityName: modelRef.entityName, modelVersion: String(modelRef.modelVersion) });
      return (
        <div>
          <Text>{`The workflow ${workflow.name} is no longer in this model. It may have been renamed or replaced.`}</Text>{' '}
          {params && <Link to={`/workflows?${params.toString()}`}>Workflows of this model</Link>}
        </div>
      );
    }
    case 'failed':
      return (
        <div>
          <Text>{FAILED[workflow.what](workflow.name)}</Text>{' '}
          <Button size="small" onClick={workflow.retry}>
            Try again
          </Button>
        </div>
      );
    case 'ready':
      return (
        <>
          {workflow.notice && <Text type="secondary">{NOTICES[workflow.notice]}</Text>}
          {missing.length > 0 && (
            <Text type="secondary">
              {/* A guessed workflow may never have had them. */}
              {workflow.notice ? `It does not have: ${missing.join(', ')}.` : `This is the workflow as it is now. It no longer has: ${missing.join(', ')}.`}
            </Text>
          )}
          {stepMissing && <Text type="secondary">{`It has no state ${ofStep}, the one at the chosen step.`}</Text>}
          {modelRef && <WorkflowDiagram modelRef={modelRef} doc={workflow.doc} overlays={overlays} />}
        </>
      );
  }
}
