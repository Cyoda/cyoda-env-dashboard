import { Button, Tag, Typography } from 'antd';
import type { ModelRef } from '../../api/workflows/workflowDocTypes';
import { OffButton } from './OffButton';

/** Edit, or while editing Cancel and Review changes. */
export interface EditActionsProps {
  editing: boolean;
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

export interface HeaderProps {
  entityId: string;
  modelRef?: ModelRef;
  /** The state of the shown version. */
  state?: string;
  deleted: boolean;
  onCopyId(): void;
  edit: EditActionsProps;
}

const fixLabel = (n: number) => `Fix ${n} ${n === 1 ? 'value' : 'values'} first`;

/** The header's actions: Edit, or Cancel and Review changes while editing. */
export function EditActions({ editing, editOff, problems, changes, reviewOff, onEdit, onCancel, onReview }: EditActionsProps) {
  if (!editing) {
    return <OffButton label="Edit" off={editOff !== undefined} reason={editOff?.reason} onClick={onEdit} />;
  }
  const nothing = reviewOff === undefined && problems === 0 && changes === 0;
  const off = nothing || reviewOff !== undefined;
  return (
    <>
      <Typography.Text strong>Editing the latest version</Typography.Text>
      <OffButton label="Cancel" onClick={onCancel} />
      <OffButton
        label={problems > 0 && reviewOff === undefined ? fixLabel(problems) : 'Review changes'}
        primary
        off={off}
        reason={reviewOff ?? (nothing ? 'Nothing is changed yet.' : undefined)}
        onClick={onReview}
        onRefuse={reviewOff !== undefined ? onReview : undefined}
      />
    </>
  );
}

/** Model and version, the entity id with a copy button, the state of the version shown; on the right Edit. */
export function Header({ entityId, modelRef, state, deleted, onCopyId, edit }: HeaderProps) {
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
        <EditActions {...edit} />
      </span>
    </header>
  );
}
