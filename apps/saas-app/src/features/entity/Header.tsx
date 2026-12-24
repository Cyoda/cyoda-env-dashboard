import type { MouseEvent } from 'react';
import { Button, Tag, Typography } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';
import { keptEntryState } from './lib/entryState';
import type { ModelRef } from '../../api/workflows/workflowDocTypes';
import { Transitions, type TransitionsProps } from './edit/Transitions';
import { OffButton } from './OffButton';

/** Edit, or while editing Cancel and Review changes. */
export interface EditActionsProps {
  editing: boolean;
  /** What is edited, when it is not the latest version. */
  editingWhat?: string;
  /** Edit cannot be started; the reason, when there is one to tell. */
  editOff?: { reason?: string };
  /** Values typed that are not taken over. */
  problems: number;
  /** Changes made. */
  changes: number;
  /** Review cannot be taken, e.g. while the JSON text is invalid; the reason. */
  reviewOff?: string;
  onEdit(): void;
  onCancel(): void;
  /** With problems: leads to the first one. */
  onReview(): void;
}

/** The header's actions: Workflow, Transitions, and Edit or what replaces it while editing. */
export interface ActionsProps {
  entityId: string;
  /** Workflow is off; the reason. */
  workflowOff?: string;
  transitions: TransitionsProps;
  edit: EditActionsProps;
}

export interface HeaderProps extends ActionsProps {
  modelRef?: ModelRef;
  /** The state of the shown version. */
  state?: string;
  deleted: boolean;
  onCopyId(): void;
}

const fixLabel = (n: number) => `Fix ${n} ${n === 1 ? 'value' : 'values'} first`;

/** The header's actions: Edit, or Cancel and Review changes while editing. */
export function EditActions({ editing, editingWhat, editOff, problems, changes, reviewOff, onEdit, onCancel, onReview }: EditActionsProps) {
  if (!editing) {
    return <OffButton label="Edit" off={editOff !== undefined} reason={editOff?.reason} onClick={onEdit} />;
  }
  const nothing = reviewOff === undefined && problems === 0 && changes === 0;
  const off = nothing || reviewOff !== undefined;
  return (
    <>
      <Typography.Text strong>{editingWhat ?? 'Editing the latest version'}</Typography.Text>
      <OffButton label="Cancel" onClick={onCancel} />
      <OffButton
        label={problems > 0 && reviewOff === undefined ? fixLabel(problems) : 'Review changes'}
        primary
        off={off}
        reason={reviewOff ?? (nothing ? 'Nothing has changed.' : undefined)}
        onClick={onReview}
        onRefuse={reviewOff !== undefined ? onReview : undefined}
      />
    </>
  );
}

/** The workflow page of the entity: a link, which goes there within the app on a plain click. */
function WorkflowLink({ entityId, off }: { entityId: string; off?: string }) {
  const navigate = useNavigate();
  // The entry's own state, which Back to the entity gives back, so that Back to Instances still finds its way.
  const kept = keptEntryState(useLocation().state);
  const to = `/instances/${encodeURIComponent(entityId)}/workflow`;
  const onClick = (event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to, kept === undefined ? undefined : { state: kept });
  };
  if (off !== undefined) return <OffButton label="Workflow" off reason={off} onClick={() => undefined} />;
  return (
    <Button href={to} onClick={onClick}>
      Workflow
    </Button>
  );
}

/** Workflow, Transitions, and Edit, or Cancel and Review changes while editing. */
export function Actions({ entityId, workflowOff, transitions, edit }: ActionsProps) {
  return (
    <>
      <WorkflowLink entityId={entityId} off={workflowOff} />
      <Transitions {...transitions} />
      <EditActions {...edit} />
    </>
  );
}

/** Model and version, the entity id with a copy button, the state of the version shown; on the right the actions. */
export function Header({ entityId, modelRef, state, deleted, onCopyId, transitions, edit }: HeaderProps) {
  const workflowOff = deleted ? 'A deleted entity is in no workflow.' : undefined;
  return (
    <header className="entity-page__header">
      <Typography.Title level={4} style={{ margin: 0 }}>
        {modelRef ? `${modelRef.entityName}.${modelRef.modelVersion}` : 'Entity'}
      </Typography.Title>
      <Typography.Text code>{entityId}</Typography.Text>
      <Button size="small" onClick={onCopyId}>
        Copy id
      </Button>
      {state && <Tag>{state}</Tag>}
      {deleted && <Tag color="error">DELETED</Tag>}
      <span className="entity-page__end">
        <Actions entityId={entityId} workflowOff={workflowOff} transitions={transitions} edit={edit} />
      </span>
    </header>
  );
}
