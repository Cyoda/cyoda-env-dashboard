import React, { useState } from 'react';
import { Alert, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { keepsNumbers } from '../../../api/exactJson';
import type { ModelRef } from '../../../api/workflows';
import { getInstancesGateway } from '../../../api/instances';
import { JsonEditor } from '../JsonEditor';
import { TransitionList } from '../TransitionList';
import './DetailsTab.css';

const { Title, Text } = Typography;

export const CANNOT_KEEP_NUMBERS =
  'This browser cannot keep long numbers exact, so entities can be viewed here but not changed. A current version of Chrome, Edge, Firefox or Safari can. Long numbers may be shown rounded.';

const MetaRow: React.FC<{ label: string; value?: string | null; mono?: boolean }> = ({ label, value, mono }) => (
  <div className="instance-meta-row">
    <div className="instance-meta-label">{label}</div>
    <div className={`instance-meta-value${mono ? ' instance-meta-mono' : ''}`}>{value ?? '—'}</div>
  </div>
);

export interface DetailsTabProps {
  entityId: string;
  modelRef: ModelRef | null;
  workflowName: string;
}

export const DetailsTab: React.FC<DetailsTabProps> = ({ entityId, modelRef, workflowName }) => {
  const query = useQuery({
    queryKey: ['instances', 'load', entityId],
    queryFn: () => getInstancesGateway().load(entityId),
  });

  const [editedBody, setEditedBody] = useState<Record<string, unknown> | undefined>(undefined);
  const [parseValid, setParseValid] = useState(true);
  const [notObject, setNotObject] = useState(false);
  const editable = keepsNumbers();

  if (query.isLoading) return <Text>Loading…</Text>;
  if (query.isError) return <Text type="danger">Failed to load: {(query.error as Error).message}</Text>;

  const { data, meta } = query.data!;
  const dataUpdatedAt = query.dataUpdatedAt;

  const onJsonChange = ({ parsed, valid }: { parsed: unknown; valid: boolean }) => {
    const isObject = valid && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
    setParseValid(valid);
    setNotObject(valid && !isObject);
    if (isObject) {
      setEditedBody(parsed as Record<string, unknown>);
    }
  };

  const bodyForFire = editedBody ?? data;

  return (
    <div className="instance-details-tab">
      <Title level={4}>Standard fields</Title>
      <div className="instance-meta-list">
        <MetaRow label="Id" value={meta?.id} mono />
        <MetaRow label="State" value={meta?.state} />
        <MetaRow label="Created Date" value={meta?.creationDate} mono />
        <MetaRow label="Last Updated" value={meta?.lastUpdateTime} mono />
      </div>
      {!editable && <Alert type="warning" message={CANNOT_KEEP_NUMBERS} showIcon />}
      {editable && (
        <TransitionList
          entityId={entityId}
          modelRef={modelRef}
          workflowName={workflowName}
          entityBody={bodyForFire}
          currentState={meta?.state ?? ''}
          disabled={!parseValid || notObject}
          ifMatch={meta?.transactionId}
        />
      )}
      <div>
        <div className="instance-data-header">
          <Title level={4} style={{ margin: 0 }}>Entity</Title>
          {!parseValid && <Alert type="warning" message="Invalid JSON — fix to enable transitions" showIcon />}
          {parseValid && notObject && <Alert type="warning" message="An entity is a JSON object — fix to enable transitions" showIcon />}
        </div>
        <JsonEditor
          value={data}
          onChange={editable ? onJsonChange : undefined}
          height={520}
          resetKey={dataUpdatedAt}
        />
      </div>
    </div>
  );
};
