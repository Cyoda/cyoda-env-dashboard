import React, { useEffect, useId, useState } from 'react';
import { Alert, Button, Modal, Segmented, Select, Space, Table, Tag, Typography } from 'antd';
import { useInfiniteQuery } from '@tanstack/react-query';
import { getInstancesGateway, type AuditEvent } from '../../api/instances';

const { Text } = Typography;

type Severity = 'INFO' | 'ERROR' | 'DEBUG' | 'WARN';
const SEVERITIES: Severity[] = ['DEBUG', 'INFO', 'WARN', 'ERROR'];

type Scope = 'version' | 'entity';

export interface WorkflowEventsProps {
  open: boolean;
  onClose: () => void;
  entityId: string;
  /** The version: its events first, with a switch to those of the whole entity. */
  transactionId?: string;
  /** "version 5"; without it the version is named by its transaction id. */
  versionName?: string;
}

/**
 * How the state machine ran: the workflow events of one version, or of the
 * whole entity. The data changes are in the versions themselves.
 */
export const WorkflowEvents: React.FC<WorkflowEventsProps> = ({ open, onClose, entityId, transactionId: version, versionName }) => {
  // cyoda-go answers the events of exactly the severity asked for, so it starts with all of them.
  const [severity, setSeverity] = useState<Severity | 'ALL'>('ALL');
  // Each time it opens, it starts with the version.
  const [scope, setScope] = useState<Scope>('version');
  useEffect(() => {
    if (open) setScope('version');
  }, [open, version]);
  const transactionId = scope === 'version' ? version : undefined;
  const titleId = useId();
  const query = useInfiniteQuery({
    queryKey: ['instances', 'audit', entityId, transactionId ?? null, severity],
    queryFn: ({ pageParam }) => getInstancesGateway().loadAuditEvents(entityId, {
      eventType: 'StateMachine',
      limit: 50,
      transactionId,
      cursor: pageParam,
      ...(severity === 'ALL' ? {} : { severity }),
    }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasNext ? last.nextCursor : undefined),
    enabled: open,
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];

  const columns = [
    {
      title: 'Time', dataIndex: 'utcTime',
      render: (t: string) => t ? new Date(t).toLocaleString() : '',
    },
    {
      title: 'Severity', dataIndex: 'severity',
      render: (s: string) => {
        const color = s === 'ERROR' ? 'red' : s === 'WARN' ? 'orange' : s === 'DEBUG' ? 'default' : 'blue';
        return <Tag color={color}>{s}</Tag>;
      },
    },
    {
      title: 'Actor', dataIndex: 'actor',
      render: (a: AuditEvent['actor']) => a?.name ?? '',
    },
    { title: 'Transaction ID', dataIndex: 'transactionId' },
    { title: 'State', dataIndex: 'state', render: (s?: string) => s ?? '-' },
    { title: 'Event Type', dataIndex: 'eventType', render: (e?: string) => e ?? '' },
    { title: 'Details', dataIndex: 'details', render: (d?: string) => <Text style={{ fontSize: 11 }}>{d ?? ''}</Text> },
  ];

  const title = transactionId === undefined
    ? 'Workflow events of the whole entity'
    : `Workflow events of ${versionName ?? `transaction ${transactionId}`}`;

  return (
    <Modal open={open} onCancel={onClose} footer={null} width={1200} title={<span id={titleId}>{title}</span>} aria-labelledby={titleId}>
      <p>cyoda-go does not keep the events of most failed attempts.</p>
      <Space style={{ marginBottom: 12 }} wrap>
        {version !== undefined && (
          <Segmented
            aria-label="Events of"
            value={scope}
            onChange={(value) => setScope(value as Scope)}
            options={[
              { label: 'This version', value: 'version' },
              { label: 'The whole entity', value: 'entity' },
            ]}
          />
        )}
        <Text>Severity:</Text>
        <Select aria-label="Severity" value={severity} onChange={setSeverity} style={{ width: 120 }}
          options={[
            { value: 'ALL', label: 'All' },
            ...SEVERITIES.map((s) => ({ value: s, label: s })),
          ]} />
      </Space>
      {query.isError && (
        <Alert type="error" showIcon style={{ marginBottom: 12 }} message={`The events could not be loaded: ${(query.error as Error).message}`} />
      )}
      <Table dataSource={items} columns={columns as any} rowKey={(r) => r.eventId ?? `${r.transactionId}/${r.utcTime}/${r.eventType ?? ''}`} size="small" loading={query.isLoading}
        pagination={{ pageSize: 10, showTotal: (total) => (total === 1 ? '1 event' : `${total} events`) }} />
      {query.hasNextPage && (
        <Button onClick={() => query.fetchNextPage()} loading={query.isFetchingNextPage}>Load more</Button>
      )}
    </Modal>
  );
};
