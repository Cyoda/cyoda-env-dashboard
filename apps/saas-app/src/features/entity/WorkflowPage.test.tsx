import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import type { ModelRef } from '../../api/workflows/workflowDocTypes';
import { WorkflowPage } from './WorkflowPage';

const captured: { props?: { transitions: { startStateName: string }[]; currentState: string; workflowId: string } } = {};
vi.mock('../graph/GraphicalStateMachine', () => ({
  GraphicalStateMachine: (props: NonNullable<typeof captured.props>) => {
    captured.props = props;
    return <div data-testid="graph-stub" />;
  },
}));

const gateway = { load: vi.fn(), loadChanges: vi.fn(), loadAuditEvents: vi.fn(), fireTransition: vi.fn(), save: vi.fn() };
vi.mock('../../api/instances', () => ({ getInstancesGateway: () => gateway }));
vi.mock('../../api/models', () => ({ loadSimpleView: () => new Promise(() => {}) }));
const workflows = { loadWorkflow: vi.fn() };
vi.mock('../../api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/workflows')>()),
  getWorkflowGateway: () => workflows,
}));

const doc = (name: string) => ({
  version: '1.0', name, initialState: 'draft',
  states: { draft: { transitions: [{ name: 'submit', next: 'sent', manual: true }] }, sent: { transitions: [] } },
});
const found = (workflowName: string) => ({
  auditEventType: 'StateMachine', eventType: 'WORKFLOW_FOUND', severity: 'INFO', utcTime: '2026-12-01T10:00:00Z',
  transactionId: 'tx-1', data: { workflowName },
});

// The hook the page is given, for when the events name no workflow: stable answers.
const FIRST_ACTIVE = { workflowName: 'first', isLoading: false };
const fallback = vi.fn<(ref: ModelRef | null, named: string | undefined) => { workflowName?: string; isLoading: boolean }>();

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <WorkflowPage entityId="eid" useFallbackName={fallback} />
        </MemoryRouter>
      </QueryClientProvider>
    </App>,
  );
}

describe('WorkflowPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete captured.props;
    window.localStorage.clear();
    gateway.load.mockResolvedValue({
      data: { a: 1 },
      meta: { id: 'eid', state: 'draft', transactionId: 'tx-1', modelKey: { name: 'Order', version: 2 } },
    });
    gateway.loadChanges.mockResolvedValue([{ transactionId: 'tx-1', changeType: 'CREATE', timestamp: '2026-12-01T10:00:00Z', user: 'ada' }]);
    gateway.loadAuditEvents.mockResolvedValue({ items: [found('named')], hasNext: false });
    workflows.loadWorkflow.mockImplementation(async (_ref: ModelRef, name: string) => doc(name));
    fallback.mockImplementation((_ref, named) => (named === undefined ? FIRST_ACTIVE : { workflowName: named, isLoading: false }));
  });

  it('shows the graph of the workflow the events name, with the present state', async () => {
    renderIt();
    await waitFor(() => expect(screen.getByTestId('graph-stub')).toBeInTheDocument());
    expect(workflows.loadWorkflow).toHaveBeenCalledWith({ entityName: 'Order', modelVersion: 2 }, 'named');
    expect(captured.props!.workflowId).toBe('Order/2/named');
    expect(captured.props!.transitions).toHaveLength(1);
    expect(captured.props!.transitions[0].startStateName).toBe('draft');
    expect(captured.props!.currentState).toBe('draft');
    expect(screen.getByRole('heading', { name: 'Workflow named' })).toBeInTheDocument();
    expect(screen.queryByText(/do not name its workflow/)).toBeNull();
  });

  it('else shows the workflow found for the entity\'s own model, and says the events do not name one', async () => {
    gateway.loadAuditEvents.mockResolvedValue({ items: [], hasNext: false });
    renderIt();
    await waitFor(() => expect(screen.getByTestId('graph-stub')).toBeInTheDocument());
    expect(fallback).toHaveBeenLastCalledWith({ entityName: 'Order', modelVersion: 2 }, undefined);
    expect(workflows.loadWorkflow).toHaveBeenCalledWith({ entityName: 'Order', modelVersion: 2 }, 'first');
    expect(
      screen.getByText('The events of this entity do not name its workflow. This is a workflow of its model, which may not be the one the entity is in.'),
    ).toBeInTheDocument();
  });

  it('has no transition buttons: the viewer has them', async () => {
    renderIt();
    await waitFor(() => expect(screen.getByTestId('graph-stub')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'submit' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Fire/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'loopback' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to the entity' })).toHaveAttribute(
      'href',
      '/instances/eid?entityName=Order&modelVersion=2',
    );
  });

  it('says when the workflow cannot be loaded', async () => {
    workflows.loadWorkflow.mockRejectedValue(new Error('nope'));
    renderIt();
    expect(await screen.findByText('The workflow named could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
