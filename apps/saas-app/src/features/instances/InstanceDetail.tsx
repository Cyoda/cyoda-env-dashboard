/**
 * InstanceDetail — one entity, in four tabs, or five with the data tab first.
 *
 * Spec: docs/superpowers/specs/2026-04-17-cloud-instances-design.md §3.8
 */
import React, { useMemo } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button, Space, Tabs, Typography } from 'antd';
import { ArrowLeftOutlined } from '@ant-design/icons';
import type { ModelRef } from '../../api/workflows';
import { DetailsTab } from './tabs/DetailsTab';
import { AuditTab, type EventsDialogProps } from './tabs/AuditTab';
import { DataLineageTab } from './tabs/DataLineageTab';
import { useResolvedWorkflowName } from './useResolvedWorkflowName';
import { useNarrow } from '../../components/useNarrow';

const { Title, Text } = Typography;

export interface InstanceDetailProps {
  /** Given: the first tab, "Data", shows it and is open at first. */
  dataTab?: React.ReactNode;
  /** What the Workflow tab shows. Features do not import each other: the routes give it. */
  workflowTab?: React.ReactNode;
  /** The workflow events of a transaction, opened from the Audit tab. */
  EventsDialog?: React.ComponentType<EventsDialogProps>;
}

export const InstanceDetail: React.FC<InstanceDetailProps> = ({ dataTab, workflowTab, EventsDialog }) => {
  const { instanceId: entityId } = useParams<{ instanceId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  // On a narrow screen the page needs its width for the tabs and the data.
  const narrow = useNarrow();
  const entityName = searchParams.get('entityName') ?? '';
  const modelVersionParam = searchParams.get('modelVersion');
  const modelVersion = modelVersionParam === null ? NaN : Number(modelVersionParam);
  const urlWorkflowName = searchParams.get('workflowName') ?? undefined;
  const modelRef = useMemo<ModelRef | null>(() => (
    entityName && !Number.isNaN(modelVersion) ? { entityName, modelVersion } : null
  ), [entityName, modelVersion]);

  const { workflowName, isLoading: workflowNameLoading } = useResolvedWorkflowName(modelRef, urlWorkflowName);

  const items = useMemo(() => [
    ...(dataTab === undefined ? [] : [{ key: 'data', label: 'Data', children: dataTab }]),
    { key: 'details', label: 'Details', children: <DetailsTab entityId={entityId!} modelRef={modelRef} workflowName={workflowName ?? ''} /> },
    { key: 'workflow', label: 'Workflow', children: workflowTab },
    { key: 'audit', label: 'Audit', children: <AuditTab entityId={entityId!} EventsDialog={EventsDialog} /> },
    { key: 'lineage', label: 'Data Lineage', children: <DataLineageTab entityId={entityId!} /> },
  ], [dataTab, workflowTab, EventsDialog, entityId, modelRef, workflowName]);

  if (!entityId) return null;

  return (
    <Space direction="vertical" style={{ width: '100%', padding: narrow ? '16px 0' : 16 }} size="middle">
      <Button icon={<ArrowLeftOutlined />} onClick={() => navigate(
        `/instances?entityName=${encodeURIComponent(entityName)}&modelVersion=${modelVersion}`,
      )}>Back to Instances</Button>
      <Title level={2}>Instances / {workflowNameLoading ? '…' : (workflowName ?? '(no workflow)')}</Title>
      <Text>ID: <Text strong>{entityId}</Text>{modelRef ? ` | Model: ${modelRef.entityName}.${modelRef.modelVersion}` : ''}</Text>
      <Tabs items={items} />
    </Space>
  );
};


