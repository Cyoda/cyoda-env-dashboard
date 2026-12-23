import { Button, Tag, Typography } from 'antd';
import type { ModelRef } from '../../api/workflows/workflowDocTypes';

export interface HeaderProps {
  entityId: string;
  modelRef?: ModelRef;
  /** The state of the shown version. */
  state?: string;
  deleted: boolean;
  onCopyId(): void;
}

/** Model and version, the entity id with a copy button, and the state of the version shown. */
export function Header({ entityId, modelRef, state, deleted, onCopyId }: HeaderProps) {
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
    </header>
  );
}
