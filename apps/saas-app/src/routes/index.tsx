import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AppLayout } from '../components/AppLayout';

type StatemachineModule = typeof import('@cyoda/statemachine-react');

// The code editor is large, so it is loaded with the screens that show it and
// not with the login page. It must be set up before the first editor is made.
const screen = (pick: (m: StatemachineModule) => React.ComponentType) =>
  React.lazy(async () => {
    await import('../monaco');
    const m = await import('@cyoda/statemachine-react');
    return { default: pick(m) };
  });

const Workflows = screen((m) => m.Workflows);
const WorkflowEditorCloud = screen((m) => m.WorkflowEditorCloud);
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
      <Route path="workflow/:entityName/:modelVersion/new" element={<WorkflowEditorCloud />} />
      <Route path="workflow/:entityName/:modelVersion/:workflowName" element={<WorkflowEditorCloud />} />
      <Route path="instances" element={<Instances />} />
      <Route path="instances/:instanceId" element={<InstanceDetail />} />
      <Route path="*" element={<Navigate to={defaultRoute} replace />} />
    </Route>
  </Routes>
);
