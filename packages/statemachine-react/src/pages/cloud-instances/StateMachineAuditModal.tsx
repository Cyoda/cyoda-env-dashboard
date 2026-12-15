import React, { useState } from 'react';
import { Alert, Button, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import { useInfiniteQuery } from '@tanstack/react-query';
import { HelperFeatureFlags } from '@cyoda/http-api-react';
import { getInstancesGateway, type AuditEvent } from '../../gateways';

const { Text } = Typography;

type Severity = 'INFO' | 'ERROR' | 'DEBUG' | 'WARN';
const SEVERITIES: Severity[] = ['DEBUG', 'INFO', 'WARN', 'ERROR'];

export interface StateMachineAuditModalProps {
  open: boolean;
  onClose: () => void;
  entityId: string;
  /** When provided, the audit query is scoped to a single transaction. */
  transactionId?: string;
}

export const StateMachineAuditModal: React.FC<StateMachineAuditModalProps> = ({ open, onClose, entityId, transactionId }) => {
  // cyoda-go answers the events of exactly the severity asked for, so it starts with all of them.
  const go = HelperFeatureFlags.isCyodaGo();
  const [severity, setSeverity] = useState<Severity | 'ALL'>(go ? 'ALL' : 'DEBUG');
  // The data changes are in the Audit tab itself; this window shows how the state machine ran.
  const query = useInfiniteQuery({
    queryKey: ['cloud-instances', 'audit', entityId, transactionId ?? null, severity],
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

  const title = transactionId
    ? `State Machine Audit — Transaction: ${transactionId}`
    : `State Machine Audit — Entity: ${entityId}`;

  return (
    <Modal open={open} onCancel={onClose} footer={null} width={1200} title={title}>
      <Space style={{ marginBottom: 12 }}>
        <Text>{go ? 'Severity:' : 'Minimum Severity:'}</Text>
        <Select value={severity} onChange={setSeverity} style={{ width: 120 }}
          options={[
            ...(go ? [{ value: 'ALL', label: 'All' }] : []),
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
