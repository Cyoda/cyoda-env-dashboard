import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { WorkflowTab } from '../WorkflowTab';
import { getWorkflowGateway } from '../../../../api/workflows';
import { getInstancesGateway } from '../../../../api/instances';

const captured: any = {};
vi.mock('../../../graph/GraphicalStateMachine', () => ({
  GraphicalStateMachine: (props: any) => {
    Object.assign(captured, { props });
    return <div data-testid="graph-stub" />;
  },
}));

vi.mock('../../../../api/workflows', async () => {
  const actual = await vi.importActual<any>('../../../../api/workflows');
  return { ...actual, getWorkflowGateway: vi.fn() };
});
vi.mock('../../../../api/instances', async () => {
  const actual = await vi.importActual<typeof import('../../../../api/instances')>('../../../../api/instances');
  return { ...actual, getInstancesGateway: vi.fn() };
});

const sampleDoc = {
  version: '1.0', name: 'wf', initialState: 'draft',
  states: { draft: { transitions: [{ name: 't', next: 'draft', manual: true }] } },
};

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <WorkflowTab
          entityId="eid"
          modelRef={{ entityName: 'C', modelVersion: 1 }}
          workflowName="wf"
        />
      </QueryClientProvider>
    </App>
  );
}

describe('WorkflowTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const k of Object.keys(captured)) delete captured[k];
    window.localStorage.clear();
  });

  it('renders the GraphicalStateMachine with adapted shape from the workflow doc', async () => {
    vi.mocked(getWorkflowGateway).mockReturnValue({
      loadWorkflow: vi.fn().mockResolvedValue(sampleDoc),
    } as any);
    vi.mocked(getInstancesGateway).mockReturnValue({
      load: vi.fn().mockResolvedValue({ data: {}, meta: { state: 'draft' } }),
    } as any);
    renderIt();
    await waitFor(() => expect(screen.getByTestId('graph-stub')).toBeInTheDocument());
    expect(captured.props.transitions).toHaveLength(1);
    expect(captured.props.transitions[0].startStateName).toBe('draft');
    expect(captured.props.currentState).toBe('draft');
  });

  it('passes the loaded version as If-Match', async () => {
    const fireLoopback = vi.fn().mockResolvedValue(undefined);
    vi.mocked(getWorkflowGateway).mockReturnValue({ loadWorkflow: vi.fn().mockResolvedValue(sampleDoc) } as any);
    vi.mocked(getInstancesGateway).mockReturnValue({
      load: vi.fn().mockResolvedValue({ data: { a: 1 }, meta: { state: 'draft', transactionId: 'tx-9' } }),
      fireLoopback,
    } as any);
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'loopback' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Fire' }));
    await waitFor(() => expect(fireLoopback).toHaveBeenCalledWith('eid', { a: 1 }, 'tx-9'));
  });
});
