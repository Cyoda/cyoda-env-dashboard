import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { parseExact } from '../../api/exactJson';
import { SESSION_QUERY_KEY } from '../../auth/session';
import { fakeLayout } from '../../features/entity/tree/testLayout';

const gateway = { load: vi.fn(), loadChanges: vi.fn(), loadAuditEvents: vi.fn(), fireTransition: vi.fn() };
vi.mock('../../api/instances', () => ({ getInstancesGateway: () => gateway }));
vi.mock('../../api/models', () => ({ loadSimpleView: () => Promise.reject(new Error('no model')) }));
const workflows = { loadWorkflow: vi.fn() };
vi.mock('../../api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/workflows')>()),
  getWorkflowGateway: () => workflows,
}));

// The route composes the two features; this test does the same.
import { EntityPage } from '../../features/entity/EntityPage';
import { TransitionList } from '../../features/instances/TransitionList';

fakeLayout();

const REF = { entityName: 'order', modelVersion: 1 };
const before = { data: parseExact('{"status":"new"}'), meta: { id: 'e1', transactionId: 'a', state: 'NEW' } };
const after = { data: parseExact('{"status":"sent"}'), meta: { id: 'e1', transactionId: 'b', state: 'SENT' } };
const change = (transactionId: string, changeType: string) => ({ transactionId, changeType, timestamp: '2026-12-01T10:00:00Z', user: 'ada' });

let fired = false;
beforeEach(() => {
  fired = false;
  gateway.loadAuditEvents.mockResolvedValue({ items: [], hasNext: false });
  gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) =>
    o?.transactionId === 'a' ? before : fired ? after : before,
  );
  gateway.loadChanges.mockImplementation(async () =>
    fired ? [change('b', 'UPDATE'), change('a', 'CREATE')] : [change('a', 'CREATE')],
  );
  gateway.fireTransition.mockImplementation(async () => {
    fired = true;
  });
  workflows.loadWorkflow.mockResolvedValue({
    version: '1.0', name: 'wf', initialState: 'NEW',
    states: { NEW: { transitions: [{ name: 'submit', next: 'SENT', manual: true }] }, SENT: { transitions: [] } },
  });
});

describe('a transition fired on the old tabs', () => {
  it('shows in the viewer as a new version', async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(SESSION_QUERY_KEY, { environmentName: 'test', provider: { displayName: 'test' }, person: { id: 'p1', displayName: 'Ada' } });
    // A data router, as in the app: the viewer asks before it is left.
    const router = createMemoryRouter(
      [
        {
          path: '*',
          element: (
            <>
              <EntityPage entityId="e1" modelRef={REF} embedded />
              <TransitionList entityId="e1" modelRef={REF} workflowName="wf" entityBody={{}} currentState="NEW" ifMatch="a" />
            </>
          ),
        },
      ],
      { initialEntries: ['/instances/e1'] },
    );
    render(
      <App>
        <QueryClientProvider client={client}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </App>,
    );
    const value = async () => within(await screen.findByRole('treeitem', { name: /status/ })).getByTestId('value').textContent;
    await waitFor(async () => expect(await value()).toBe('"new"'));
    await user.click(await screen.findByRole('button', { name: 'submit' }));
    await user.click(await screen.findByRole('button', { name: /^Fire$/ }));
    await waitFor(async () => expect(await value()).toBe('"sent"'));
  });
});
