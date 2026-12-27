/**
 * A workflow of cyoda-go, shown and not edited: workflows are written with
 * coding agents and reach an environment by CI/CD or import. The diagram and the
 * JSON show the workflow as cyoda-go exported it; Export saves and Copy copies that JSON,
 * with one difference: a processor's attachEntity false, which cyoda-go 0.9.1
 * leaves out of an export, is written out, since an import without it stores
 * true. So the file imports back to what is stored.
 */
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Button, Radio, Result, Space, Spin, Tag, Typography } from 'antd';
import { CopyOutlined, DownloadOutlined } from '@ant-design/icons';
import { modelName, tabAddress, workflowAddress } from '../../addresses';
import type { ModelRef, WorkflowDoc } from '../../api/workflows';
import { withAttachEntity } from '../../api/workflows/HttpWorkflowGateway';
import { useWorkflowDoc, useWorkflowsList } from '../../api/queries';
import { PageHeading } from '../../components/PageHeading';
import { WorkflowDiagram } from '../graph/LazyWorkflowDiagram';
import { StateCount } from './StateCount';
import { useStateCounts } from './useStateCounts';
import { ConfigView } from './views/ConfigView';

const { Paragraph } = Typography;

/** The JSON the JSON view shows, Export saves and Copy copies. Numbers kept as their text are written as they were read. */
const jsonOf = (doc: WorkflowDoc) => JSON.stringify(doc, null, 2);

function download(doc: WorkflowDoc) {
  const url = URL.createObjectURL(new Blob([jsonOf(doc)], { type: 'application/json' }));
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

/** Links to the workflows of the model, when it has others than the one shown. */
function OtherWorkflows({ modelRef, name }: WorkflowReadOnlyProps) {
  const { data = [] } = useWorkflowsList(modelRef);
  if (data.length < 2) return null;
  return (
    <nav aria-label="Workflows of this model" style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', overflowWrap: 'anywhere' }}>
      {data.map((workflow) => (
        <Link
          key={workflow.name}
          to={workflowAddress(modelRef, workflow.name)}
          aria-current={workflow.name === name ? 'page' : undefined}
          style={workflow.name === name ? { fontWeight: 600, borderBottom: '2px solid currentColor' } : undefined}
        >
          {workflow.active ? workflow.name : `${workflow.name} (inactive)`}
        </Link>
      ))}
    </nav>
  );
}

export const WorkflowReadOnly: React.FC<WorkflowReadOnlyProps> = ({ modelRef, name }) => {
  const { message } = App.useApp();
  const [view, setView] = useState<'graph' | 'json'>('graph');
  // The state chosen in the diagram, of the workflow it was chosen in.
  const [choice, setChoice] = useState<{ name: string; state?: string }>();
  const chosen = choice?.name === name ? choice.state : undefined;
  const query = useWorkflowDoc(modelRef, name);
  const doc = useMemo(() => (query.data ? withAttachEntity(query.data) : undefined), [query.data]);
  const counts = useStateCounts(modelRef, doc !== undefined);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      void message.success('Copied');
    } catch {
      void message.error('Could not copy');
    }
  };

  let body: React.ReactNode;
  if (query.isError) {
    body = <Result status="warning" title={(query.error as Error).message} extra={<Link to={tabAddress(modelRef, 'workflows')}>Back to workflows</Link>} />;
  } else if (!doc) {
    body = <Spin style={{ margin: 24 }} />;
  } else {
    body = (
      <>
        {doc.desc && <Paragraph style={{ margin: 0 }}>{doc.desc}</Paragraph>}
        <Space wrap>
          <Radio.Group
            value={view}
            onChange={(e) => {
              setView(e.target.value);
              setChoice(undefined);
            }}
            optionType="button"
            buttonStyle="solid"
            options={[
              { label: 'Diagram', value: 'graph' },
              { label: 'JSON', value: 'json' },
            ]}
          />
          <Button icon={<DownloadOutlined aria-hidden="true" />} onClick={() => download(doc)}>Export</Button>
          <Button icon={<CopyOutlined aria-hidden="true" />} onClick={() => void copy(jsonOf(doc))}>Copy</Button>
        </Space>
        {view === 'graph' && (
          <>
            <StateCount modelRef={modelRef} state={chosen} counts={counts} />
            <WorkflowDiagram key={name} modelRef={modelRef} doc={doc} counts={counts.data} onStateChosen={(state) => setChoice({ name, state })} />
          </>
        )}
        {view === 'json' && <ConfigView json={jsonOf(doc)} />}
      </>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <OtherWorkflows modelRef={modelRef} name={name} />
      <Space align="center" wrap>
        <PageHeading title={`${modelName(modelRef)} · ${name}`}>{name}</PageHeading>
        {doc && (doc.active ? <Tag color="green">Active</Tag> : <Tag>Inactive</Tag>)}
      </Space>
      {body}
    </div>
  );
};
