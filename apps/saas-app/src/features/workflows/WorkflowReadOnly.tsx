/**
 * A workflow of cyoda-go, shown and not edited: workflows are written with
 * coding agents and reach an environment by CI/CD or import. The diagram and the
 * JSON show the workflow as cyoda-go exported it, and Export saves that JSON,
 * with one difference: a processor's attachEntity false, which cyoda-go 0.9.1
 * leaves out of an export, is written out, since an import without it stores
 * true. So the file imports back to what is stored.
 */
import React, { useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Button, Radio, Result, Space, Spin, Tag, Typography } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import type { WorkflowDoc } from '../../api/workflows';
import { WorkflowNotFoundError } from '../../api/workflows/errors';
import { withAttachEntity } from '../../api/workflows/HttpWorkflowGateway';
import { useWorkflowDoc } from '../../api/queries';
import { WorkflowDiagram } from '../graph/LazyWorkflowDiagram';
import { StateCount } from './StateCount';
import { useStateCounts } from './useStateCounts';
import { ConfigView } from './views/ConfigView';

const { Title, Paragraph } = Typography;

/** Saves the JSON the JSON view shows. */
function download(doc: WorkflowDoc) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${doc.name}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // A browser may start the download after the click has returned.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export const WorkflowReadOnly: React.FC = () => {
  const params = useParams<{ entityName: string; modelVersion: string; workflowName?: string }>();
  const [view, setView] = useState<'graph' | 'json'>('graph');
  const [chosen, setChosen] = useState<string>();
  const isBadRef = !params.entityName || Number.isNaN(Number(params.modelVersion));
  const modelRef = { entityName: params.entityName ?? '', modelVersion: Number(params.modelVersion) };
  // The route of the old new-workflow page, .../new, has no name in it. It
  // still shows a workflow named "new" if the model has one.
  const isOldNewAddress = params.workflowName === undefined;

  const query = useWorkflowDoc(modelRef, params.workflowName ?? 'new', !isBadRef);
  const doc = useMemo(() => (query.data ? withAttachEntity(query.data) : undefined), [query.data]);
  const counts = useStateCounts(modelRef, doc !== undefined);

  if (isBadRef) {
    return <Result status="404" title="Bad workflow URL" subTitle="entityName or modelVersion missing or invalid." extra={<a href="/workflows">Back to workflows</a>} />;
  }
  const list = `/workflows?${new URLSearchParams({ entityName: modelRef.entityName, modelVersion: String(modelRef.modelVersion) })}`;
  // There are no new workflows here: an old link or bookmark leads to the model's list.
  if (isOldNewAddress && query.error instanceof WorkflowNotFoundError) return <Navigate to={list} replace />;
  if (query.isError) {
    return <Result status="warning" title={(query.error as Error).message} extra={<Link to={list}>Back to workflows</Link>} />;
  }
  if (!doc) return <Spin style={{ margin: 24 }} />;

  return (
    <div style={{ padding: 16 }}>
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Space align="center" wrap>
          <Title level={3} style={{ margin: 0 }}>{doc.name}</Title>
          {doc.active ? <Tag color="green">Active</Tag> : <Tag>Inactive</Tag>}
        </Space>
        {doc.desc && <Paragraph style={{ margin: 0 }}>{doc.desc}</Paragraph>}
        <Space wrap>
          <Radio.Group
            value={view}
            onChange={(e) => {
              setView(e.target.value);
              setChosen(undefined);
            }}
            optionType="button"
            buttonStyle="solid"
            options={[
              { label: 'Diagram', value: 'graph' },
              { label: 'JSON', value: 'json' },
            ]}
          />
          <Button icon={<DownloadOutlined />} onClick={() => download(doc)}>Export</Button>
        </Space>
        {view === 'graph' && (
          <>
            <StateCount modelRef={modelRef} state={chosen} counts={counts} />
            <WorkflowDiagram modelRef={modelRef} doc={doc} counts={counts.data} onStateChosen={setChosen} />
          </>
        )}
        {view === 'json' && <ConfigView doc={doc} />}
      </Space>
    </div>
  );
};
