import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AppLayout } from '../components/AppLayout';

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
const InstanceDetail = screen((m) => m.InstanceDetail);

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
