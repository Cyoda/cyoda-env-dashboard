import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { allowRouterRequests } from '../../components/__tests__/dataRouter';

vi.mock('../../components/AppLayout', () => ({ AppLayout: () => <Outlet /> }));
vi.mock('../../pages/Login', () => ({ default: () => <div>login page</div> }));
vi.mock('../../monaco', () => ({}));
vi.mock('../../features', () => {
  const Workflows = () => <div>workflows screen</div>;
  const WorkflowReadOnly = () => <div>workflow screen</div>;
  const Instances = () => <div>instances screen</div>;
  const InstanceDetail = ({ dataTab, workflowTab, EventsDialog }: { dataTab?: React.ReactNode; workflowTab?: React.ReactNode; EventsDialog?: unknown }) => (
    <div>
      instance detail screen
      {dataTab}
      {workflowTab}
      {EventsDialog === WorkflowEvents && 'with the workflow events'}
    </div>
  );
  const WorkflowEvents = () => null;
  const useResolvedWorkflowName = () => ({ workflowName: 'wf', isLoading: false });
  const WorkflowPage = (p: { entityId: string; embedded?: boolean; useFallbackName: unknown }) => (
    <div>{`workflow page ${p.entityId}${p.embedded ? ', embedded' : ''}${p.useFallbackName === useResolvedWorkflowName ? ', with the fallback' : ''}`}</div>
  );
  const EntityPage = (p: { entityId: string; modelRef?: { entityName: string; modelVersion: number }; embedded: boolean }) => (
    <div>
      {`entity page ${p.entityId}, ${p.modelRef ? `${p.modelRef.entityName}.${p.modelRef.modelVersion}` : 'model from the entity'}${p.embedded ? ', embedded' : ''}`}
    </div>
  );
  return { Workflows, WorkflowReadOnly, Instances, InstanceDetail, EntityPage, WorkflowPage, WorkflowEvents, useResolvedWorkflowName };
});

import { AppRoutes } from '../index';

allowRouterRequests();

// As in App: one data route that holds every route.
const at = (path: string) =>
  render(<RouterProvider router={createMemoryRouter([{ path: '*', element: <AppRoutes /> }], { initialEntries: [path] })} />);

describe('routes', () => {
  it.each([
    '/reporting/reports',
    '/tasks',
    '/processing-ui',
    '/entity-viewer',
    '/trino',
    '/workflow/new',
    '/state/1',
    '/',
  ])('sends %s to Workflows', async (path) => {
    at(path);
    expect(await screen.findByText('workflows screen')).toBeInTheDocument();
  });

  it.each([
    ['/workflows', 'workflows screen'],
    ['/workflow/Order/1/new', 'workflow screen'],
    ['/workflow/Order/1/main', 'workflow screen'],
    ['/instances', 'instances screen'],
    ['/instances/abc', /instance detail screen/],
    ['/login', 'login page'],
  ])('keeps %s', async (path, text) => {
    at(path);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('puts the viewer into the entity screen as its data tab', async () => {
    at('/instances/abc?entityName=Order&modelVersion=2&workflowName=wf');
    expect(await screen.findByText('entity page abc, Order.2, embedded')).toBeInTheDocument();
  });

  it.each([
    '/instances/abc',
    '/instances/abc?entityName=Order',
    '/instances/abc?entityName=Order&modelVersion=x',
    '/instances/abc?modelVersion=2',
  ])('lets the viewer take the model from the entity on %s', async (path) => {
    at(path);
    expect(await screen.findByText('entity page abc, model from the entity, embedded')).toBeInTheDocument();
  });

  it('shows the workflow of an entity on its own page', async () => {
    at('/instances/abc/workflow');
    expect(await screen.findByText('workflow page abc, with the fallback')).toBeInTheDocument();
  });

  it('puts the workflow page and the workflow events into the entity screen', async () => {
    at('/instances/abc?entityName=Order&modelVersion=2');
    expect(await screen.findByText('workflow page abc, embedded, with the fallback')).toBeInTheDocument();
    expect(screen.getByText(/with the workflow events/)).toBeInTheDocument();
  });
});
