import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, useLocation, type Location } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { SESSION_QUERY_KEY } from '../../auth/session';
import { fakeCodeLayout } from '../../components/__tests__/codeLayout';
import { allowRouterRequests } from '../../components/__tests__/dataRouter';
import { Unstyled } from '../../components/__tests__/unstyled';
import { fakeLayout } from './tree/testLayout';

vi.mock('../graph/GraphicalStateMachine', () => ({ GraphicalStateMachine: () => <div data-testid="graph-stub" /> }));
const gateway = { load: vi.fn(), loadChanges: vi.fn(), loadAuditEvents: vi.fn(), save: vi.fn(), loadTransitionNames: vi.fn() };
vi.mock('../../api/instances', () => ({ getInstancesGateway: () => gateway }));
vi.mock('../../api/models', () => ({
  loadSimpleView: async () => ({ model: { $: { '.note': 'STRING' } } }),
  validateData: async () => ({ fits: true, message: '' }),
}));
vi.mock('../../api/entityStats', () => ({ countMatching: async () => 0 }));
vi.mock('../../api/workflows/HttpWorkflowGateway', () => ({ readStoredWorkflows: async () => [] }));
const workflows = { loadWorkflow: vi.fn() };
vi.mock('../../api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/workflows')>()),
  getWorkflowGateway: () => workflows,
}));

import { EntityPage } from './EntityPage';
import { WorkflowPage } from './WorkflowPage';

fakeLayout();
fakeCodeLayout();
allowRouterRequests();

const FROM = { find: '{"modelRef":{"entityName":"shipment","modelVersion":1},"conditions":[],"columns":[]}', page: 3, job: 'j9' };
const PICKS = '{"ticked":["$.note"]}';

let seen: Location;
function Spy() {
  seen = useLocation();
  return null;
}

function renderIt(state?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(SESSION_QUERY_KEY, { environmentName: 't', provider: { displayName: 't' }, person: { id: 'p', displayName: 'P' } });
  const router = createMemoryRouter(
    [
      { path: '/instances/:instanceId', element: <><EntityPage entityId="e1" /><Spy /></> },
      { path: '/instances/:instanceId/workflow', element: <><WorkflowPage entityId="e1" /><Spy /></> },
      { path: '*', element: <><p>somewhere else</p><Spy /></> },
    ],
    { initialEntries: [{ pathname: '/instances/e1', search: '?entityName=shipment&modelVersion=1', state }] },
  );
  return render(
    <App>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </App>,
    { wrapper: Unstyled },
  );
}

describe('the entity and its workflow page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    gateway.loadAuditEvents.mockResolvedValue({
      items: [{ auditEventType: 'StateMachine', eventType: 'WORKFLOW_FOUND', severity: 'INFO', utcTime: '2026-12-01T10:00:00Z', transactionId: 'tx', data: { workflowName: 'wf' } }],
      hasNext: false,
    });
    gateway.loadChanges.mockResolvedValue([{ transactionId: 'tx', timestamp: '2026-12-01T10:00:00Z', user: 'ada', changeType: 'CREATE' }]);
    gateway.load.mockResolvedValue({ data: { note: 'x' }, meta: { id: 'e1', transactionId: 'tx', state: 'SENT', modelKey: { name: 'shipment', version: 1 } } });
    gateway.loadTransitionNames.mockResolvedValue([]);
    workflows.loadWorkflow.mockResolvedValue({ version: '1.0', name: 'wf', initialState: 'a', states: { a: { transitions: [] } } });
  });

  it('keeps from and picks through entity, workflow and Back to the entity', async () => {
    const user = userEvent.setup();
    renderIt({ from: FROM, picks: PICKS, other: 1 });
    await user.click(await screen.findByRole('link', { name: 'Workflow' }));
    await screen.findByTestId('graph-stub');
    expect(seen.pathname).toBe('/instances/e1/workflow');
    expect(seen.state).toEqual({ from: FROM, picks: PICKS });
    await user.click(screen.getByRole('link', { name: 'Back to the entity' }));
    await screen.findByRole('link', { name: 'Back to Instances' });
    expect(seen.pathname).toBe('/instances/e1');
    expect(seen.state).toEqual({ from: FROM, picks: PICKS });
    await user.click(screen.getByRole('link', { name: 'Back to Instances' }));
    await screen.findByText('somewhere else');
    expect(seen.state).toEqual(FROM);
  });

  it('without state, both links go as before', async () => {
    const user = userEvent.setup();
    renderIt();
    await user.click(await screen.findByRole('link', { name: 'Workflow' }));
    await screen.findByTestId('graph-stub');
    expect(seen.state).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Back to the entity' }));
    await screen.findByRole('link', { name: 'Back to Instances' });
    expect(seen.state).toBeNull();
  });
});
