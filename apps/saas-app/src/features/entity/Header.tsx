import { useId } from 'react';
import { Button, Tag, Tooltip, Typography } from 'antd';
import type { ModelRef } from '../../api/workflows/workflowDocTypes';
import { usePressed } from './usePressed';

/** Edit, or while editing Cancel and Review changes. */
export interface EditActionsProps {
  editing: boolean;
  /** Edit cannot be started; the reason, when there is one to tell. */
  editOff?: { reason?: string };
  /** Values typed that are not taken over. */
  problems: number;
  /** Changes made. */
  changes: number;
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

/** A button that may be off, with the reason as its description and tooltip. It keeps the focus when off. */
function ActionButton(props: { label: string; primary?: boolean; off?: boolean; reason?: string; onClick(): void }) {
  const { label, primary, off, reason } = props;
  const reasonId = useId();
  const pressed = usePressed();
  return (
    <>
      {/* The tooltip names its own popup on its child: the span keeps the button's description. */}
      <Tooltip title={reason} trigger={['hover', 'focus']}>
        <span>
          <Button
            type={primary && !off ? 'primary' : 'default'}
            aria-disabled={off || undefined}
            aria-describedby={reason ? reasonId : undefined}
            style={pressed(false, off)}
            onClick={off ? undefined : props.onClick}
          >
            {label}
          </Button>
        </span>
      </Tooltip>
      {reason && (
        <span id={reasonId} hidden>
          {reason}
        </span>
      )}
    </>
  );
}

const fixLabel = (n: number) => `Fix ${n} ${n === 1 ? 'value' : 'values'} first`;

/** The header's actions: Edit, or Cancel and Review changes while editing. */
export function EditActions({ editing, editOff, problems, changes, onEdit, onCancel, onReview }: EditActionsProps) {
  if (!editing) {
    return <ActionButton label="Edit" off={editOff !== undefined} reason={editOff?.reason} onClick={onEdit} />;
  }
  const nothing = problems === 0 && changes === 0;
  return (
    <>
      <Typography.Text strong>Editing the latest version</Typography.Text>
      <ActionButton label="Cancel" onClick={onCancel} />
      <ActionButton
        label={problems > 0 ? fixLabel(problems) : 'Review changes'}
        primary
        off={nothing}
        reason={nothing ? 'Nothing is changed yet.' : undefined}
        onClick={onReview}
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
