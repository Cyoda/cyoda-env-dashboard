/** The workflow diagram, whose editor is loaded when a diagram is first shown. */
import React, { Suspense } from 'react';
import { Spin } from 'antd';
import type { WorkflowDiagramProps } from './WorkflowDiagram';

const Diagram = React.lazy(() => import('./WorkflowDiagram'));

export const WorkflowDiagram: React.FC<WorkflowDiagramProps> = (props) => (
  <Suspense fallback={<Spin style={{ margin: 24 }} />}>
    <Diagram {...props} />
  </Suspense>
);
