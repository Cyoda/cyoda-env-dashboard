import React, { useMemo } from 'react';
import { Routes, Route, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { AppLayout } from '../components/AppLayout';
import type { ModelRef } from '../api/workflows/workflowDocTypes';

type Screens = typeof import('../features');

// The code editor is large, so it is loaded with the screens that show it and
// not with the login page. It must be set up before the first editor is made.
const screen = (pick: (m: Screens) => React.ComponentType) =>
  React.lazy(async () => {
    await import('../monaco');
    const m = await import('../features');
    return { default: pick(m) };
  });

const Workflows = screen((m) => m.Workflows);
const WorkflowReadOnly = screen((m) => m.WorkflowReadOnly);
const Instances = screen((m) => m.Instances);

/** The model in the link, when both parts of it are there and valid. */
function modelRefOf(entityName: string | null, modelVersion: string | null): ModelRef | undefined {
  if (!entityName || modelVersion === null || !/^\d+$/.test(modelVersion)) return undefined;
  return { entityName, modelVersion: Number(modelVersion) };
}

// One entity: the viewer as the first tab of the entity screen, its workflow and
// its workflow events. Features do not import each other, so they are put
// together here.
const InstanceDetail = screen(({ InstanceDetail: Detail, EntityPage, WorkflowPage, WorkflowEvents, useResolvedWorkflowName }) =>
  function InstanceScreen() {
    const { instanceId } = useParams<{ instanceId: string }>();
    const [params] = useSearchParams();
    const entityName = params.get('entityName');
    const modelVersion = params.get('modelVersion');
    const modelRef = useMemo(() => modelRefOf(entityName, modelVersion), [entityName, modelVersion]);
    if (!instanceId) return <Detail />;
    return (
      <Detail
        dataTab={<EntityPage key={instanceId} entityId={instanceId} modelRef={modelRef} embedded />}
        workflowTab={<WorkflowPage key={instanceId} entityId={instanceId} useFallbackName={useResolvedWorkflowName} embedded />}
        EventsDialog={WorkflowEvents}
      />
    );
  },
);

// The workflow of one entity, with its present state.
const EntityWorkflow = screen(({ WorkflowPage, useResolvedWorkflowName }) =>
  function EntityWorkflowScreen() {
    const { instanceId } = useParams<{ instanceId: string }>();
    return instanceId ? <WorkflowPage key={instanceId} entityId={instanceId} useFallbackName={useResolvedWorkflowName} /> : null;
  },
);

// Login page - not lazy-loaded to avoid flash on initial load
import Login from '../pages/Login';

const defaultRoute = '/workflows';

export const AppRoutes: React.FC = () => (
  <Routes>
    <Route path="/login" element={<Login />} />

    <Route path="/" element={<AppLayout />}>
      <Route index element={<Navigate to={defaultRoute} replace />} />
      <Route path="workflows" element={<Workflows />} />
      <Route path="workflow/:entityName/:modelVersion/new" element={<WorkflowReadOnly />} />
      <Route path="workflow/:entityName/:modelVersion/:workflowName" element={<WorkflowReadOnly />} />
      <Route path="instances" element={<Instances />} />
      <Route path="instances/:instanceId" element={<InstanceDetail />} />
      <Route path="instances/:instanceId/workflow" element={<EntityWorkflow />} />
      <Route path="*" element={<Navigate to={defaultRoute} replace />} />
    </Route>
  </Routes>
);
