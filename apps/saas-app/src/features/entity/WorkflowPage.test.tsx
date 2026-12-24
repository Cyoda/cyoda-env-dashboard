import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

const gateway = { load: vi.fn(), loadChanges: vi.fn(), loadAuditEvents: vi.fn(), save: vi.fn() };
vi.mock('../../api/instances', () => ({ getInstancesGateway: () => gateway }));
vi.mock('../../api/models', () => ({ loadSimpleView: () => new Promise(() => {}) }));
// The workflows tell a loopback from a named transition; none here.
vi.mock('../../api/workflows/HttpWorkflowGateway', async (orig) => ({
  ...(await orig<typeof import('../../api/workflows/HttpWorkflowGateway')>()),
  readStoredWorkflows: async () => [],
}));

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

// The hook for when the events name no workflow: stable answers, the same object on every call.
type Answer = { workflowName?: string; isLoading: boolean; isError: boolean; retry(): void };
const noRetry = () => undefined;
const FIRST_ACTIVE: Answer = { workflowName: 'first', isLoading: false, isError: false, retry: noRetry };
const NONE_FOUND: Answer = { workflowName: undefined, isLoading: false, isError: false, retry: noRetry };
const retryFallback = vi.fn();
const FALLBACK_FAILED: Answer = { workflowName: undefined, isLoading: false, isError: true, retry: retryFallback };
const NAMED = new Map<string, Answer>();
/** The answer for a workflow the events name, made once per name. */
const namedAnswer = (named: string): Answer => {
  let answer = NAMED.get(named);
  if (answer === undefined) {
    answer = { workflowName: named, isLoading: false, isError: false, retry: noRetry };
    NAMED.set(named, answer);
  }
  return answer;
};
const fallback = vi.fn<(ref: ModelRef | null, named: string | undefined) => Answer>();
vi.mock('./useResolvedWorkflowName', () => ({
  useResolvedWorkflowName: (ref: ModelRef | null, named: string | undefined) => fallback(ref, named),
}));

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <WorkflowPage entityId="eid" />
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
    fallback.mockImplementation((_ref, named) => (named === undefined ? FIRST_ACTIVE : namedAnswer(named)));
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
    // The address names the entity alone: the entity names its model.
    expect(screen.getByRole('link', { name: 'Back to the entity' })).toHaveAttribute('href', '/instances/eid');
  });

  it('says when the workflow cannot be loaded', async () => {
    workflows.loadWorkflow.mockRejectedValue(new Error('nope'));
    renderIt();
    expect(await screen.findByText('The workflow named could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('says when the entity names no model, instead of loading for ever', async () => {
    gateway.load.mockResolvedValue({ data: { a: 1 }, meta: { id: 'eid', state: 'draft', transactionId: 'tx-1' } });
    gateway.loadAuditEvents.mockResolvedValue({ items: [], hasNext: false });
    renderIt();
    expect(await screen.findByText('The entity names no model, so its workflow is not known.')).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  describe('when it cannot find out', () => {
    const EVENTS_FAILED = 'The events of this entity could not be loaded, so it is not known which workflow it runs in.';

    it('says the events could not be loaded, shows no graph, and tries again', async () => {
      gateway.loadAuditEvents.mockRejectedValueOnce(new Error('down'));
      fallback.mockImplementation((_ref, named) => (named === undefined ? NONE_FOUND : namedAnswer(named)));
      renderIt();
      expect(await screen.findByText(EVENTS_FAILED)).toBeInTheDocument();
      expect(screen.queryByTestId('graph-stub')).toBeNull();
      expect(screen.queryByText(/has no workflow/)).toBeNull();
      expect(screen.queryByText(/do not name its workflow/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.getByTestId('graph-stub')).toBeInTheDocument());
      expect(captured.props!.workflowId).toBe('Order/2/named');
      expect(screen.queryByText(EVENTS_FAILED)).toBeNull();
    });

    it('says what it shows when the events failed and the model has an active workflow', async () => {
      gateway.loadAuditEvents.mockRejectedValue(new Error('down'));
      renderIt();
      await waitFor(() => expect(screen.getByTestId('graph-stub')).toBeInTheDocument());
      expect(captured.props!.workflowId).toBe('Order/2/first');
      expect(
        screen.getByText('The events could not be loaded; this is the first active workflow of the model, which may not be the one it runs in.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/do not name its workflow/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    });

    it('says the workflows of the model could not be loaded, and tries again', async () => {
      gateway.loadAuditEvents.mockResolvedValue({ items: [], hasNext: false });
      fallback.mockImplementation((_ref, named) => (named === undefined ? FALLBACK_FAILED : namedAnswer(named)));
      renderIt();
      expect(await screen.findByText('The workflows of this model could not be loaded.')).toBeInTheDocument();
      expect(screen.queryByText(/has no workflow/)).toBeNull();
      expect(screen.queryByTestId('graph-stub')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(retryFallback).toHaveBeenCalled();
    });
  });
});
