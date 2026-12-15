/**
 * The workflows of one model, with the actions of each row. The page checks an
 * action before it is written; the check refuses, with its reason, what would
 * leave the model without an active workflow. There is no Delete.
 */

import React from 'react';
import { Table, Button, Space, Tag, Empty } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { WorkflowSummary } from '../../api/workflows';

export interface WorkflowsTableProps {
  workflows: WorkflowSummary[];
  loading: boolean;
  onEdit: (name: string) => void;
  onDuplicate: (name: string) => void;
  onRename: (name: string) => void;
  onDeactivate: (name: string) => void;
  onActivate: (name: string) => void;
}

export const WorkflowsTable: React.FC<WorkflowsTableProps> = ({
  workflows,
  loading,
  onEdit,
  onDuplicate,
  onRename,
  onDeactivate,
  onActivate,
}) => {
  const columns: ColumnsType<WorkflowSummary> = [
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
      sorter: (a, b) => a.name.localeCompare(b.name),
    },
    {
      title: 'Description',
      dataIndex: 'desc',
      key: 'desc',
      render: (v?: string) => v ?? '—',
    },
    {
      title: 'Active',
      dataIndex: 'active',
      key: 'active',
      render: (v?: boolean) =>
        v ? <Tag color="green">Active</Tag> : <Tag>Inactive</Tag>,
    },
    {
      title: 'Initial state',
      dataIndex: 'initialState',
      key: 'initialState',
      render: (v?: string) => v ?? '—',
    },
    {
      title: 'Actions',
      key: 'actions',
      render: (_v, row) => (
        <Space>
          <Button size="small" onClick={() => onEdit(row.name)}>
            Open
          </Button>
          <Button size="small" onClick={() => onDuplicate(row.name)}>
            Duplicate
          </Button>
          <Button size="small" onClick={() => onRename(row.name)}>
            Rename
          </Button>
          {row.active ? (
            <Button size="small" onClick={() => onDeactivate(row.name)}>
              Deactivate
            </Button>
          ) : (
            <Button size="small" onClick={() => onActivate(row.name)}>
              Activate
            </Button>
          )}
        </Space>
      ),
    },
  ];

  if (workflows.length === 0 && !loading) {
    return <Empty description="No workflows in this model" />;
  }

  return (
    <Table
      rowKey="name"
      columns={columns}
      dataSource={workflows}
      loading={loading}
      // Pagination intentionally off — workflow counts per model are small in
      // practice (typically <20). Reconsider above ~50 rows.
      pagination={false}
    />
  );
};
