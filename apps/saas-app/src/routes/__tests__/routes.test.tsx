import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { allowRouterRequests } from '../../components/__tests__/dataRouter';

vi.mock('../../components/AppLayout', () => ({ AppLayout: () => <Outlet /> }));
vi.mock('../../pages/Login', () => ({ default: () => <div>login page</div> }));
vi.mock('../../features', () => {
  const Workflows = () => <div>workflows screen</div>;
  const WorkflowReadOnly = () => <div>workflow screen</div>;
  const Instances = () => <div>instances screen</div>;
  const WorkflowPage = (p: { entityId: string }) => <div>{`workflow page ${p.entityId}`}</div>;
  const EntityPage = (p: Record<string, unknown>) => <div>{`entity page ${JSON.stringify(p)}`}</div>;
  return { Workflows, WorkflowReadOnly, Instances, EntityPage, WorkflowPage };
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
    ['/instances/abc', /entity page/],
    ['/login', 'login page'],
  ])('keeps %s', async (path, text) => {
    at(path);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it.each([
    '/instances/abc',
    '/instances/abc?entityName=Order&modelVersion=2&workflowName=wf',
    '/instances/abc?v=t1&field=%24.note',
  ])('shows the entity of the id alone on %s: the entity names its model', async (path) => {
    at(path);
    expect(await screen.findByText('entity page {"entityId":"abc"}')).toBeInTheDocument();
  });

  it('shows the workflow of an entity on its own page', async () => {
    at('/instances/abc/workflow');
    expect(await screen.findByText('workflow page abc')).toBeInTheDocument();
  });
});
