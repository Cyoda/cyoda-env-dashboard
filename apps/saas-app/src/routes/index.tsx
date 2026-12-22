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

// One entity: the viewer as the first tab of the entity screen. Features do not
// import each other, so the two are put together here.
const InstanceDetail = screen(({ InstanceDetail: Detail, EntityPage }) =>
  function InstanceScreen() {
    const { instanceId } = useParams<{ instanceId: string }>();
    const [params] = useSearchParams();
    const entityName = params.get('entityName');
    const modelVersion = params.get('modelVersion');
    const modelRef = useMemo(() => modelRefOf(entityName, modelVersion), [entityName, modelVersion]);
    const data = instanceId ? <EntityPage key={instanceId} entityId={instanceId} modelRef={modelRef} embedded /> : undefined;
    return <Detail dataTab={data} />;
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
      <Route path="*" element={<Navigate to={defaultRoute} replace />} />
    </Route>
  </Routes>
);
