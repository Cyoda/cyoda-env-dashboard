import React, { useMemo, useState } from 'react';
import { Button, Space, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { GraphicalStateMachine } from '../graph/GraphicalStateMachine';
import { getWorkflowGateway, type ModelRef } from '../../api/workflows';
import type { WorkflowDoc } from '../../api/workflows/workflowDocTypes';
import { queryKeys } from '../../api/queries';
import { workflowDocToGraphShape } from '../graph/workflowDocToGraphShape';
import { loadPositions, savePositions } from '../graph/positionsStorage';
import type { PositionsMap } from '../graph/types';
import { workflowOf } from './lib/versions';
import { useEntity } from './useEntity';

const { Title, Text } = Typography;

const GUESSED = 'The events of this entity do not name its workflow. This is a workflow of its model, which may not be the one the entity is in.';
const EVENTS_FAILED = 'The events of this entity could not be loaded, so it is not known which workflow it runs in.';
const GUESSED_WITHOUT_EVENTS =
  'The events could not be loaded; this is the first active workflow of the model, which may not be the one it runs in.';
const WORKFLOWS_FAILED = 'The workflows of this model could not be loaded.';

/**
 * Finds a workflow of the model when the events name none; `named` is the one
 * they name. `isError` when the model's workflows could not be loaded.
 */
export type FallbackName = (
  ref: ModelRef | null,
  named: string | undefined,
) => { workflowName?: string; isLoading: boolean; isError?: boolean; retry?(): void };

export interface WorkflowPageProps {
  entityId: string;
  /**
   * The workflow to show when the events of the entity name none. Features do
   * not import each other, so the routes give it.
   */
  useFallbackName: FallbackName;
  /** Shown as a tab of another screen: without a title and the way back. */
  embedded?: boolean;
}

/** The entity's page in the old screen, which needs the model in the address. */
function entityLink(entityId: string, ref: ModelRef | undefined): string {
  const path = `/instances/${encodeURIComponent(entityId)}`;
  if (ref === undefined) return path;
  const params = new URLSearchParams({ entityName: ref.entityName, modelVersion: String(ref.modelVersion) });
  return `${path}?${params.toString()}`;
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
export function WorkflowPage({ entityId, useFallbackName, embedded = false }: WorkflowPageProps) {
  const entity = useEntity(entityId, undefined);
  const { latest, events, ref } = entity;
  const named = events.isSuccess ? workflowOf(events.data) : undefined;
  // Only once the events have nothing to say, or could not be loaded, is the model asked.
  const guessing = !events.isPending && named === undefined;
  const fallback = useFallbackName(guessing && ref !== undefined ? ref : null, named);
  const guessed = guessing && ref !== undefined && fallback.isError !== true ? fallback.workflowName : undefined;
  const name = named ?? guessed;
  const finding = latest.isPending || events.isPending || (guessing && (ref === undefined || fallback.isLoading));
  const tryAgain = (what: () => void) => (
    <Button size="small" onClick={what}>
      Try again
    </Button>
  );
  const retryEvents = () => {
    void events.refetch();
    if (fallback.isError) fallback.retry?.();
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
        {WORKFLOWS_FAILED} {tryAgain(() => fallback.retry?.())}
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
    <Space direction="vertical" style={{ width: '100%', padding: embedded ? undefined : 16 }}>
      {!embedded && <Link to={entityLink(entityId, ref)}>Back to the entity</Link>}
      <Title level={embedded ? 4 : 2} style={{ margin: 0 }}>
        {name === undefined ? 'Workflow' : `Workflow ${name}`}
      </Title>
      <Space wrap>
        {!embedded && <Text code>{entityId}</Text>}
        {!embedded && ref && <Text>{`${ref.entityName}.${ref.modelVersion}`}</Text>}
        {state && <Tag>{state}</Tag>}
      </Space>
      {body}
    </Space>
  );
}
