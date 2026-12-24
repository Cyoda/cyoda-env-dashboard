import React, { useMemo, useState } from 'react';
import { Button, Space, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { keptEntryState } from './lib/entryState';
import { GraphicalStateMachine } from '../graph/GraphicalStateMachine';
import { getWorkflowGateway, type ModelRef } from '../../api/workflows';
import type { WorkflowDoc } from '../../api/workflows/workflowDocTypes';
import { queryKeys } from '../../api/queries';
import { workflowDocToGraphShape } from '../graph/workflowDocToGraphShape';
import { loadPositions, savePositions } from '../graph/positionsStorage';
import type { PositionsMap } from '../graph/types';
import { workflowOf } from './lib/versions';
import { useEntity } from './useEntity';
import { useResolvedWorkflowName } from './useResolvedWorkflowName';

const { Title, Text } = Typography;

const GUESSED = 'The events of this entity do not name its workflow. This is a workflow of its model, which may not be the one the entity is in.';
const EVENTS_FAILED = 'The events of this entity could not be loaded, so it is not known which workflow it runs in.';
const GUESSED_WITHOUT_EVENTS =
  'The events could not be loaded; this is the first active workflow of the model, which may not be the one it runs in.';
const WORKFLOWS_FAILED = 'The workflows of this model could not be loaded.';
const NO_MODEL = 'The entity names no model, so its workflow is not known.';

export interface WorkflowPageProps {
  entityId: string;
}

function Graph({ modelRef, name, doc, state }: { modelRef: ModelRef; name: string; doc: WorkflowDoc; state: string }) {
  const shape = useMemo(() => workflowDocToGraphShape(doc), [doc]);
  const [positions, setPositions] = useState<PositionsMap | null>(() => loadPositions(modelRef, name));
  return (
    <GraphicalStateMachine
      workflowId={`${modelRef.entityName}/${modelRef.modelVersion}/${name}`}
      transitions={shape.transitions}
      processes={shape.processes}
      criteria={shape.criteria}
      positionsMap={positions}
      onUpdatePositionsMap={(next) => {
        setPositions(next);
        savePositions(modelRef, name, next);
      }}
      currentState={state}
      minHeight="500px"
    />
  );
}

/**
 * The workflow of an entity as a graph, with its present state. The workflow
 * is the one its events name, else one of its own model. The transitions are
 * fired from the viewer, not here.
 */
export function WorkflowPage({ entityId }: WorkflowPageProps) {
  const kept = keptEntryState(useLocation().state);
  const entity = useEntity(entityId);
  const { latest, events, ref } = entity;
  const named = events.isSuccess ? workflowOf(events.data) : undefined;
  // Only once the events have nothing to say, or could not be loaded, is the model asked.
  const guessing = !events.isPending && named === undefined;
  const fallback = useResolvedWorkflowName(guessing && ref !== undefined ? ref : null, named);
  const guessed = guessing && ref !== undefined && !fallback.isError ? fallback.workflowName : undefined;
  const name = named ?? guessed;
  // Without a model, once the entity is there, there is nothing more to wait for.
  const noModel = latest.isSuccess && ref === undefined;
  const finding = latest.isPending || events.isPending || (guessing && !noModel && (ref === undefined || fallback.isLoading));
  const tryAgain = (what: () => void) => (
    <Button size="small" onClick={what}>
      Try again
    </Button>
  );
  const retryEvents = () => {
    void events.refetch();
    if (fallback.isError) fallback.retry();
  };

  const doc = useQuery({
    queryKey: ref && name ? queryKeys.workflowDoc(ref, name) : ['workflowDoc', null],
    queryFn: () => getWorkflowGateway().loadWorkflow(ref!, name!),
    enabled: ref !== undefined && name !== undefined,
  });
  const state = latest.data?.meta?.state ?? '';

  let body: React.ReactNode;
  if (latest.isError) {
    body = (
      <Text>
        The entity could not be loaded.{' '}
        <Button size="small" onClick={() => void latest.refetch()}>
          Try again
        </Button>
      </Text>
    );
  } else if (finding) {
    body = <Text>Loading…</Text>;
  } else if (noModel) {
    body = <Text>{NO_MODEL}</Text>;
  } else if (events.isError && name === undefined) {
    // Without the events, nothing is shown as its workflow unless the model has one to offer.
    body = (
      <Text>
        {EVENTS_FAILED} {tryAgain(retryEvents)}
      </Text>
    );
  } else if (name === undefined && fallback.isError) {
    body = (
      <Text>
        {WORKFLOWS_FAILED} {tryAgain(fallback.retry)}
      </Text>
    );
  } else if (ref === undefined || name === undefined) {
    body = <Text>This entity's model has no workflow.</Text>;
  } else if (doc.isError) {
    body = (
      <Text>
        {`The workflow ${name} could not be loaded.`}{' '}
        <Button size="small" onClick={() => void doc.refetch()}>
          Try again
        </Button>
      </Text>
    );
  } else if (!doc.data) {
    body = <Text>Loading…</Text>;
  } else {
    body = (
      <>
        {named === undefined &&
          (events.isError ? (
            <Text type="secondary">
              {GUESSED_WITHOUT_EVENTS} {tryAgain(retryEvents)}
            </Text>
          ) : (
            <Text type="secondary">{GUESSED}</Text>
          ))}
        <Graph key={`${ref.entityName}/${ref.modelVersion}/${name}`} modelRef={ref} name={name} doc={doc.data} state={state} />
      </>
    );
  }

  return (
    <Space direction="vertical" style={{ width: '100%', padding: 16 }}>
      <Link to={`/instances/${encodeURIComponent(entityId)}`} state={kept}>Back to the entity</Link>
      <Title level={2} style={{ margin: 0 }}>
        {name === undefined ? 'Workflow' : `Workflow ${name}`}
      </Title>
      <Space wrap>
        <Text code>{entityId}</Text>
        {ref && <Text>{`${ref.entityName}.${ref.modelVersion}`}</Text>}
        {state && <Tag>{state}</Tag>}
      </Space>
      {body}
    </Space>
  );
}
