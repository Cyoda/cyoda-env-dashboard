/**
 * One workflow, drawn by the Cyoda workflow editor in its `inspect` mode: the
 * workflow is locked, while its states can be moved and laid out again. A click
 * on a state or a transition opens its details, read-only. Loaded on its own,
 * as the editor is large.
 */
import './zodWithoutEval';
import React, { useEffect, useMemo, useRef } from 'react';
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
  /** What each state shows, by its name, instead of `counts`. */
  overlays?: Readonly<Record<string, StateOverlay>>;
  /** The state chosen in the diagram; undefined for a transition, the workflow or nothing. */
  onStateChosen?(state: string | undefined): void;
  /** Names the room the page gives the diagram. When it changes, the workflow is fitted into it again. */
  room?: string;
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

/** Returns the ref for the diagram's element. */
function useFitted(room: string | undefined) {
  const element = useRef<HTMLDivElement>(null);
  const fittedFor = useRef(room);
  useEffect(() => {
    if (room === fittedFor.current) return undefined;
    // The editor learns its new size after the first frame.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        fittedFor.current = room;
        // The editor has no call for it, only its button. Starting it again would close the details that are open.
        element.current?.querySelector<HTMLButtonElement>('button[title="Fit view"]')?.click();
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [room]);
  return element;
}

export default function WorkflowDiagram({ modelRef, doc, counts, overlays: given, onStateChosen, room }: WorkflowDiagramProps) {
  const element = useFitted(room);
  const narrow = useNarrow();
  const dark = useDarkTheme();
  // The editor refuses a model's name that cyoda-go accepts, such as one with a space. It shows none, so it gets another.
  const text = useMemo(() => JSON.stringify({ entityName: 'Model', modelVersion: 1, workflows: [doc] }), [doc]);
  const places = layoutKey(modelRef, doc.name);
  const { document, problem } = useMemo(() => read(text), [text]);
  const overlays = useMemo(
    (): StateOverlays =>
      given
        ? Object.assign(Object.create(null), { [doc.name]: given })
        : overlaysOf(doc.name, Object.keys(doc.states ?? {}), counts),
    [doc, counts, given],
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
      <div ref={element} className="workflow-diagram" data-testid="workflow-diagram">
        <WorkflowEditor
          // The editor reads its document once, when it mounts.
          key={places + text}
          document={document}
          mode="inspect"
          localStorageKey={places}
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
