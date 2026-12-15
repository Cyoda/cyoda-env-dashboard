/**
 * GraphicalView: the graph of the read-only view. It turns the workflow into
 * the shape GraphicalStateMachine takes, and keeps the positions of dragged
 * states in localStorage.
 *
 * Spec: docs/superpowers/specs/2026-04-17-cloud-workflow-editor-layout-pivot.md §3.7
 */
import React, { useMemo, useState } from 'react';
import { GraphicalStateMachine } from '../../graph/GraphicalStateMachine';
import { workflowDocToGraphShape } from '../../graph/workflowDocToGraphShape';
import { loadPositions, savePositions } from '../../graph/positionsStorage';
import type { ModelRef, WorkflowDoc } from '../../../api/workflows';
import type { PositionsMap } from '../../graph/types';

export interface GraphicalViewProps {
  doc: WorkflowDoc;
  modelRef: ModelRef;
  workflowName: string;
}

export const GraphicalView: React.FC<GraphicalViewProps> = ({ doc, modelRef, workflowName }) => {
  const shape = useMemo(() => workflowDocToGraphShape(doc), [doc]);
  const [positions, setPositions] = useState<PositionsMap | null>(() =>
    loadPositions(modelRef, workflowName),
  );

  return (
    <GraphicalStateMachine
      workflowId={`${modelRef.entityName}/${modelRef.modelVersion}/${workflowName}`}
      transitions={shape.transitions}
      processes={shape.processes}
      criteria={shape.criteria}
      positionsMap={positions}
      onUpdatePositionsMap={(next) => {
        setPositions(next);
        savePositions(modelRef, workflowName, next);
      }}
      minHeight="600px"
    />
  );
};
