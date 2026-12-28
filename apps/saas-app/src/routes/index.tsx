import React from 'react';
import { Link, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Space, Spin, Typography } from 'antd';
import { AppLayout } from '../components/AppLayout';
import { MODELS, placeOf, readModel, segment, tabAddress, workflowAddress } from '../addresses';
import { useWorkflowDoc } from '../api/queries';
import { WorkflowNotFoundError } from '../api/workflows/errors';
import type { ModelRef } from '../api/workflows/workflowDocTypes';
import { ModelScreen } from './ModelScreen';
import { newAddress } from './oldAddresses';

type Screens = typeof import('../features');

// The screens are loaded together, after the login page.
const screen = <P extends object>(pick: (m: Screens) => React.ComponentType<P>) =>
  React.lazy(async () => {
    const m = await import('../features');
    return { default: pick(m) };
  });

const Models = screen((m) => m.Models);
const Schema = screen((m) => m.Schema);
const Workflows = screen((m) => m.Workflows);
const WorkflowReadOnly = screen((m) => m.WorkflowReadOnly);
const Entities = screen((m) => m.Entities);
const EntityPage = screen((m) => m.EntityPage);

const usePlace = () => placeOf(useLocation().pathname);

function OneWorkflow() {
  const { workflow } = usePlace();
  return (
    <ModelScreen>
      {(modelRef) =>
        workflow ? (
          <WorkflowReadOnly modelRef={modelRef} name={workflow} />
        ) : (
          <Space>
            <Typography.Text>This address names no workflow.</Typography.Text>
            <Link to={tabAddress(modelRef, 'workflows')}>Back to workflows</Link>
          </Space>
        )
      }
    </ModelScreen>
  );
}

// One entity. The id names it, and the entity names its model: any other part of the address is the viewer's.
function Entity() {
  const { entityId } = usePlace();
  return entityId ? <EntityPage key={entityId} entityId={entityId} /> : <Navigate to={MODELS} replace />;
}

/** To another address in the place of this one, with the state and the part after #. */
function Instead({ to }: { to: string }) {
  const { hash, state } = useLocation();
  return <Navigate to={`${to}${hash}`} replace state={state} />;
}

/** A model alone leads to its entities. */
function ModelAlone() {
  const { search } = useLocation();
  const { model } = usePlace();
  return <Instead to={model ? `${tabAddress(model, 'entities')}${search}` : MODELS} />;
}

/** An address from before, or none that the dashboard knows. */
function Elsewhere() {
  const { pathname, search } = useLocation();
  return <Instead to={newAddress(pathname, search) ?? MODELS} />;
}

/** The address of the former new-workflow page: a workflow may be called `new`, otherwise it leads to the list. */
function OldNewWorkflow() {
  const [, , name, version] = useLocation().pathname.split('/');
  const model = readModel(segment(name), version);
  return model ? <NewWorkflowOf model={model} /> : <Instead to={MODELS} />;
}

function NewWorkflowOf({ model }: { model: ModelRef }) {
  const { search } = useLocation();
  const { isLoading, error } = useWorkflowDoc(model, 'new');
  if (isLoading) return <Spin />;
  const to = error instanceof WorkflowNotFoundError ? tabAddress(model, 'workflows') : workflowAddress(model, 'new');
  return <Instead to={`${to}${search}`} />;
}

// Login page - not lazy-loaded to avoid flash on initial load
import Login from '../pages/Login';

/**
 * The pages of a model are side by side and not nested in a route of the model: the page of an entity then
 * stays as it is when its address gets the model it belongs to.
 */
export const AppRoutes: React.FC = () => (
  <Routes>
    <Route path="/login" element={<Login />} />

    <Route path="/" element={<AppLayout />}>
      <Route path="models" element={<Models />} />
      <Route path="models/:name/:version" element={<ModelAlone />} />
      <Route path="models/:name/:version/schema" element={<ModelScreen>{(modelRef) => <Schema modelRef={modelRef} />}</ModelScreen>} />
      <Route path="models/:name/:version/workflows" element={<ModelScreen>{(modelRef) => <Workflows modelRef={modelRef} />}</ModelScreen>} />
      <Route path="models/:name/:version/workflows/:workflow" element={<OneWorkflow />} />
      <Route path="models/:name/:version/entities" element={<ModelScreen>{(modelRef) => <Entities modelRef={modelRef} />}</ModelScreen>} />
      <Route path="models/:name/:version/entities/:id" element={<Entity />} />
      <Route path="entities/:id" element={<Entity />} />
      <Route path="workflow/:name/:version/new" element={<OldNewWorkflow />} />
      <Route index element={<Elsewhere />} />
      <Route path="*" element={<Elsewhere />} />
    </Route>
  </Routes>
);
