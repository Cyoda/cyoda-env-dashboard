import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { allowRouterRequests } from '../../components/__tests__/dataRouter';

vi.mock('../../components/AppLayout', () => ({ AppLayout: () => <Outlet /> }));
vi.mock('../../pages/Login', () => ({ default: () => <div>login page</div> }));
vi.mock('../../features', () => {
  const Workflows = () => <div>workflows screen</div>;
  const WorkflowReadOnly = () => <div>workflow screen</div>;
  const Instances = () => <div>instances screen</div>;
  const EntityPage = (p: Record<string, unknown>) => <div>{`entity page ${JSON.stringify(p)}`}</div>;
  return { Workflows, WorkflowReadOnly, Instances, EntityPage };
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

  it('leads from the old address of an entity\'s workflow to the view, in its place, with its state', async () => {
    const state = { from: { find: '{}' }, picks: '{}' };
    const router = createMemoryRouter([{ path: '*', element: <AppRoutes /> }], {
      initialEntries: ['/instances', { pathname: '/instances/a%2Fb/workflow', search: '?v=t1&show=x', state }],
    });
    render(<RouterProvider router={router} />);
    expect(await screen.findByText('entity page {"entityId":"a/b"}')).toBeInTheDocument();
    const { pathname, search } = router.state.location;
    expect(`${pathname}${search}`).toBe('/instances/a%2Fb?v=t1&show=workflow');
    expect(router.state.location.state).toEqual(state);
    await act(async () => router.navigate(-1));
    expect(router.state.location.pathname).toBe('/instances');
  });
});
