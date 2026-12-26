/**
 * One workflow, drawn by the Cyoda workflow editor in its `inspect` mode: the
 * workflow is locked, while its states can be moved and laid out again. A click
 * on a state or a transition opens its details, read-only. Loaded on its own,
 * as the editor is large.
 */
import React, { useMemo } from 'react';
import { Alert, Typography } from 'antd';
import { parseExportPayload, type WorkflowEditorDocument } from '@cyoda/workflow-core';
import { WorkflowEditor, type Selection, type StateOverlay, type StateOverlays } from '@cyoda/workflow-react';
import { useDarkTheme } from '../../components/themeMode';
import { useNarrow } from '../../components/useNarrow';
import { changesNumbers } from '../../api/exactJson';
import type { ModelRef, WorkflowDoc } from '../../api/workflows/workflowDocTypes';
import { DIAGRAM_THEMES } from './diagramTheme';
import { overlaysOf, type StateCounts } from './overlays';
import './WorkflowDiagram.css';

export interface WorkflowDiagramProps {
  modelRef: ModelRef;
  doc: WorkflowDoc;
  /** The number of entities in each state. Without it, no state shows a number. */
  counts?: StateCounts;
  /** The state an entity is in, which is marked. */
  currentState?: string;
  /** What each state shows, by its name, instead of `counts` and `currentState`. */
  overlays?: Readonly<Record<string, StateOverlay>>;
  /** The state chosen in the diagram; undefined for a transition, the workflow or nothing. */
  onStateChosen?(state: string | undefined): void;
}

/** Left to right to begin with: a window is wider than it is high. The person may turn it. */
const LAYOUT = { orientation: 'horizontal' } as const;

/** Without the overview map: it covers states in the corner of the diagram. */
const CHROME = { minimap: false };

/** Where the editor keeps the places of the states: per workflow, as models may use the same workflow name. */
export function layoutKey(modelRef: ModelRef, workflowName: string): string {
  return `cyoda.workflow-diagram:${JSON.stringify([modelRef.entityName, modelRef.modelVersion, workflowName])}`;
}

function read(text: string): { document?: WorkflowEditorDocument; problem?: string } {
  try {
    const { document, issues } = parseExportPayload(text);
    return document ? { document } : { problem: issues[0]?.message };
  } catch (err) {
    return { problem: (err as Error).message };
  }
}

export default function WorkflowDiagram({ modelRef, doc, counts, currentState, overlays: given, onStateChosen }: WorkflowDiagramProps) {
  const narrow = useNarrow();
  const dark = useDarkTheme();
  const { entityName, modelVersion } = modelRef;
  const text = useMemo(() => JSON.stringify({ entityName, modelVersion, workflows: [doc] }), [entityName, modelVersion, doc]);
  const { document, problem } = useMemo(() => read(text), [text]);
  const overlays = useMemo(
    (): StateOverlays =>
      given
        ? Object.assign(Object.create(null), { [doc.name]: given })
        : overlaysOf(doc.name, Object.keys(doc.states ?? {}), { counts, currentState }),
    [doc, counts, currentState, given],
  );

  if (!document) {
    return (
      <Alert
        type="warning"
        showIcon
        message="This workflow cannot be drawn."
        description={problem}
      />
    );
  }
  const choose = (selection: Selection) => onStateChosen?.(selection?.kind === 'state' ? selection.stateCode : undefined);
  return (
    <>
      <div className="workflow-diagram" data-testid="workflow-diagram">
        <WorkflowEditor
          // The editor reads its document once, when it mounts.
          key={text}
          document={document}
          mode="inspect"
          localStorageKey={layoutKey(modelRef, doc.name)}
          layoutOptions={narrow ? undefined : LAYOUT}
          chrome={CHROME}
          theme={dark ? DIAGRAM_THEMES.dark : DIAGRAM_THEMES.light}
          stateOverlays={overlays}
          onSelectionChange={choose}
        />
      </div>
      {changesNumbers(text) && (
        <Typography.Text type="secondary">
          The details in the diagram may round numbers. The JSON of the workflow has them as cyoda-go stores them.
        </Typography.Text>
      )}
    </>
  );
}
