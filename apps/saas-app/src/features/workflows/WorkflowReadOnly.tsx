/**
 * A workflow of cyoda-go, shown and not edited: workflows are written with
 * coding agents and reach an environment by CI/CD or import. The diagram and the
 * JSON show the workflow as cyoda-go exported it, and Export saves that JSON,
 * with one difference: a processor's attachEntity false, which cyoda-go 0.9.1
 * leaves out of an export, is written out, since an import without it stores
 * true. So the file imports back to what is stored.
 */
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Radio, Result, Space, Spin, Tag, Typography } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { modelName, tabAddress } from '../../addresses';
import type { ModelRef, WorkflowDoc } from '../../api/workflows';
import { withAttachEntity } from '../../api/workflows/HttpWorkflowGateway';
import { useWorkflowDoc } from '../../api/queries';
import { PageHeading } from '../../components/PageHeading';
import { WorkflowDiagram } from '../graph/LazyWorkflowDiagram';
import { StateCount } from './StateCount';
import { useStateCounts } from './useStateCounts';
import { ConfigView } from './views/ConfigView';

const { Paragraph } = Typography;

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

export interface WorkflowReadOnlyProps {
  modelRef: ModelRef;
  name: string;
}

export const WorkflowReadOnly: React.FC<WorkflowReadOnlyProps> = ({ modelRef, name }) => {
  const [view, setView] = useState<'graph' | 'json'>('graph');
  const [chosen, setChosen] = useState<string>();
  const query = useWorkflowDoc(modelRef, name);
  const doc = useMemo(() => (query.data ? withAttachEntity(query.data) : undefined), [query.data]);
  const counts = useStateCounts(modelRef, doc !== undefined);

  if (query.isError) {
    return <Result status="warning" title={(query.error as Error).message} extra={<Link to={tabAddress(modelRef, 'workflows')}>Back to workflows</Link>} />;
  }
  if (!doc) return <Spin style={{ margin: 24 }} />;

  return (
    <div style={{ padding: 16 }}>
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Space align="center" wrap>
          <PageHeading title={`${modelName(modelRef)} · ${doc.name}`}>{doc.name}</PageHeading>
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
