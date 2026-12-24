import React from 'react';
import { Routes, Route, Navigate, useParams } from 'react-router-dom';
import { AppLayout } from '../components/AppLayout';

type Screens = typeof import('../features');

// The screens are loaded together, after the login page.
const screen = (pick: (m: Screens) => React.ComponentType) =>
  React.lazy(async () => {
    const m = await import('../features');
    return { default: pick(m) };
  });

const Workflows = screen((m) => m.Workflows);
const WorkflowReadOnly = screen((m) => m.WorkflowReadOnly);
const Instances = screen((m) => m.Instances);

// One entity. The id names it, and the entity names its model: any other part of the address is the viewer's.
const Entity = screen(({ EntityPage }) =>
  function EntityScreen() {
    const { instanceId } = useParams<{ instanceId: string }>();
    return instanceId ? <EntityPage key={instanceId} entityId={instanceId} /> : null;
  },
);

// The workflow of one entity, with its present state.
const EntityWorkflow = screen(({ WorkflowPage }) =>
  function EntityWorkflowScreen() {
    const { instanceId } = useParams<{ instanceId: string }>();
    return instanceId ? <WorkflowPage key={instanceId} entityId={instanceId} /> : null;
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
      <Route path="instances/:instanceId" element={<Entity />} />
      <Route path="instances/:instanceId/workflow" element={<EntityWorkflow />} />
      <Route path="*" element={<Navigate to={defaultRoute} replace />} />
    </Route>
  </Routes>
);
