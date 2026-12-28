import React from 'react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { allowRouterRequests } from '../../components/__tests__/dataRouter';
import { getEntityModelList } from '../../api';
import { getWorkflowGateway } from '../../api/workflows';
import { WorkflowNotFoundError } from '../../api/workflows/errors';

vi.mock('../../components/AppLayout', () => ({ AppLayout: () => <React.Suspense><Outlet /></React.Suspense> }));
vi.mock('../../pages/Login', () => ({ default: () => <div>login page</div> }));
vi.mock('../../api', async (original) => ({ ...(await original<typeof import('../../api')>()), getEntityModelList: vi.fn() }));
vi.mock('../../api/workflows', async (original) => ({
  ...(await original<typeof import('../../api/workflows')>()),
  getWorkflowGateway: vi.fn(),
}));
const mounts = vi.hoisted(() => ({ entity: 0 }));
vi.mock('../../features', async () => {
  const { useEffect } = await import('react');
  const show = (name: string) =>
    function Screen(props: Record<string, unknown>) {
      return <div>{`${name} ${JSON.stringify(props)}`}</div>;
    };
  const EntityPage = (props: Record<string, unknown>) => {
    useEffect(() => {
      mounts.entity++;
    }, []);
    return <div>{`entity ${JSON.stringify(props)}`}</div>;
  };
  return { Models: show('models'), Schema: show('schema'), Workflows: show('workflows'), WorkflowReadOnly: show('workflow'), Entities: show('entities'), EntityPage };
});

import { AppRoutes } from '../index';

allowRouterRequests();

type Entry = string | { pathname: string; search?: string; state?: unknown };

// As in App: one data route that holds every route.
function at(...entries: Entry[]) {
  const router = createMemoryRouter([{ path: '*', element: <AppRoutes /> }], { initialEntries: entries });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const ORDER = { entityName: 'Order', modelVersion: 1 };
const model = (ref: object) => `{"modelRef":${JSON.stringify(ref)}}`;
const loadWorkflow = vi.fn();

beforeEach(() => {
  mounts.entity = 0;
  const names = ['Order', 'a%2Fb', 'a b'];
  vi.mocked(getEntityModelList).mockResolvedValue({
    data: names.map((modelName) => ({ id: modelName, modelName, modelVersion: 1, currentState: 'LOCKED' })),
  } as Awaited<ReturnType<typeof getEntityModelList>>);
  loadWorkflow.mockReset().mockImplementation(async (_ref: unknown, name: string) => ({ name, states: {} }));
  vi.mocked(getWorkflowGateway).mockReturnValue({ loadWorkflow, listWorkflows: vi.fn() } as unknown as ReturnType<typeof getWorkflowGateway>);
});

describe('routes', () => {
  it.each([
    ['/models', 'models {}'],
    ['/models/a%252Fb/1/schema?view=json', `schema ${model({ entityName: 'a%2Fb', modelVersion: 1 })}`],
    ['/models/Order/1/workflows', `workflows ${model(ORDER)}`],
    ['/models/a%252Fb/1/entities', `entities ${model({ entityName: 'a%2Fb', modelVersion: 1 })}`],
    ['/models/a%20b/1/workflows/c%2Fd', `workflow {"modelRef":{"entityName":"a b","modelVersion":1},"name":"c/d"}`],
    ['/models/Order/1/workflows/new', `workflow {"modelRef":{"entityName":"Order","modelVersion":1},"name":"new"}`],
    ['/models/Order/1/entities/abc', 'entity {"entityId":"abc"}'],
    ['/models/Gone/7/entities/abc?v=t1', 'entity {"entityId":"abc"}'],
    ['/entities/abc?v=t1', 'entity {"entityId":"abc"}'],
    ['/login', 'login page'],
  ])('shows the screen of %s', async (path, text) => {
    const router = at(path);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(`${router.state.location.pathname}${router.state.location.search}`).toBe(path);
  });

  it.each(['/', '/tasks', '/entity-viewer', '/state/1', '/models/Order/1/schema/x', '/workflow/new', '/entities'])('sends %s to the start page', async (path) => {
    const router = at(path);
    expect(await screen.findByText('models {}')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/models');
  });

  it('says when the address of a workflow cannot be read, and leads to the others', async () => {
    at('/models/Order/1/workflows/%zz');
    expect(await screen.findByText('This address names no workflow.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to workflows' })).toHaveAttribute('href', '/models/Order/1/workflows');
  });

  it('keeps the part after # when it leads elsewhere', async () => {
    const router = at('/instances/abc?x=1#here');
    await screen.findByText(/^entity/);
    expect(router.state.location).toMatchObject({ pathname: '/entities/abc', search: '?x=1', hash: '#here' });
  });

  it('sends a model alone to its entities, with query and state', async () => {
    const router = at({ pathname: '/models/a%20b/1', search: '?page=2', state: { x: 1 } });
    expect(await screen.findByText(/^entities/)).toBeInTheDocument();
    expect(router.state.location).toMatchObject({ pathname: '/models/a%20b/1/entities', search: '?page=2', state: { x: 1 } });
  });

  it('keeps the page of an entity when only its model in the address changes', async () => {
    const router = at('/entities/abc');
    await screen.findByText(/^entity/);
    await act(async () => router.navigate('/models/Order/1/entities/abc', { replace: true }));
    expect(screen.getByText('entity {"entityId":"abc"}')).toBeInTheDocument();
    expect(mounts.entity).toBe(1);
    await act(async () => router.navigate('/entities/other'));
    expect(mounts.entity).toBe(2);
  });
});

describe('the addresses from before', () => {
  const state = { from: { find: '{}' }, picks: '{}' };
  it.each([
    ['/workflows', '?entityName=a%20b&modelVersion=1&x=1', '/models/a%20b/1/workflows?x=1'],
    ['/workflows', '?x=1', '/models?x=1'],
    ['/workflow/Order/1/flow', '?x=1', '/models/Order/1/workflows/flow?x=1'],
    ['/workflow/Order/1/new', '?x=1', '/models/Order/1/workflows/new?x=1'],
    ['/instances', '?entityName=Order&modelVersion=1&page=3&x=1', '/models/Order/1/entities?page=3&x=1'],
    ['/instances', '?x=1', '/models?x=1'],
    ['/instances/a%2Fb', '?x=1', '/entities/a%2Fb?x=1'],
    ['/instances/abc/workflow', '?v=t1&show=x&x=1', '/entities/abc?v=t1&show=workflow&x=1'],
  ])('%s%s leads to its page, in its place, with its state', async (pathname, search, to) => {
    const router = at('/login', { pathname, search, state });
    await waitFor(() => expect(`${router.state.location.pathname}${router.state.location.search}`).toBe(to));
    expect(router.state.location.state).toEqual(state);
    expect(await screen.findByText(/^(models|workflows?|entities|entity) /)).toBeInTheDocument();
    await act(async () => router.navigate(-1));
    expect(router.state.location.pathname).toBe('/login');
  });

  it('…/new leads to the workflows of a model that has no workflow of that name', async () => {
    loadWorkflow.mockRejectedValue(new WorkflowNotFoundError('Order', 1, 'new'));
    const router = at('/workflow/Order/1/new?x=1');
    expect(await screen.findByText(`workflows ${model(ORDER)}`)).toBeInTheDocument();
    expect(`${router.state.location.pathname}${router.state.location.search}`).toBe('/models/Order/1/workflows?x=1');
  });

  it('…/new leads to the workflow, which tells of the failure, when it cannot be told', async () => {
    loadWorkflow.mockRejectedValue(new Error('down'));
    const router = at('/workflow/Order/1/new');
    expect(await screen.findByText(/^workflow /)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/models/Order/1/workflows/new');
  });

  it('…/new without a readable version leads to the start page', async () => {
    const router = at('/workflow/Order/x/new');
    expect(await screen.findByText('models {}')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/models');
  });
});
