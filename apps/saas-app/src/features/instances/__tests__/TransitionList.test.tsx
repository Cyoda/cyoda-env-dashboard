import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { TransitionList } from '../TransitionList';
import { getWorkflowGateway } from '../../../api/workflows';
import { getInstancesGateway } from '../../../api/instances';

vi.mock('../../../api/workflows', async () => {
  const actual = await vi.importActual<any>('../../../api/workflows');
  return { ...actual, getWorkflowGateway: vi.fn() };
});
vi.mock('../../../api/instances', async () => {
  const actual = await vi.importActual<typeof import('../../../api/instances')>('../../../api/instances');
  return { ...actual, getInstancesGateway: vi.fn() };
});

const wfDoc = {
  version: '1.0', name: 'wf', initialState: 'NEW',
  states: {
    NEW: { transitions: [{ name: 'submit', next: 'PENDING', manual: true }] },
    PENDING: { transitions: [] },
  },
};

function renderIt(props: any) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <TransitionList {...props} />
      </QueryClientProvider>
    </App>
  );
}

describe('TransitionList', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders one button per transition for the current state', async () => {
    vi.mocked(getWorkflowGateway).mockReturnValue({
      loadWorkflow: vi.fn().mockResolvedValue(wfDoc),
    } as any);
    vi.mocked(getInstancesGateway).mockReturnValue({
      fireTransition: vi.fn(),
    } as any);
    renderIt({ entityId: 'eid', modelRef: { entityName: 'C', modelVersion: 1 }, workflowName: 'wf', entityBody: {}, currentState: 'NEW' });
    expect(await screen.findByRole('button', { name: 'submit' })).toBeInTheDocument();
  });

  it('shows the "No manual transitions" hint when current state has none', async () => {
    vi.mocked(getWorkflowGateway).mockReturnValue({
      loadWorkflow: vi.fn().mockResolvedValue(wfDoc),
    } as any);
    vi.mocked(getInstancesGateway).mockReturnValue({
      fireTransition: vi.fn(),
    } as any);
    renderIt({ entityId: 'eid', modelRef: { entityName: 'C', modelVersion: 1 }, workflowName: 'wf', entityBody: {}, currentState: 'PENDING' });
    expect(await screen.findByText(/No manual transitions from this state/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'loopback' })).toBeInTheDocument();
  });

  it('clicking a button confirms then calls fireTransition with the body', async () => {
    const fire = vi.fn().mockResolvedValue(undefined);
    vi.mocked(getWorkflowGateway).mockReturnValue({
      loadWorkflow: vi.fn().mockResolvedValue(wfDoc),
    } as any);
    vi.mocked(getInstancesGateway).mockReturnValue({
      fireTransition: fire,
    } as any);
    renderIt({ entityId: 'eid', modelRef: { entityName: 'C', modelVersion: 1 }, workflowName: 'wf', entityBody: { foo: 'bar' }, currentState: 'NEW', ifMatch: 'tx-1' });
    await userEvent.click(await screen.findByRole('button', { name: 'submit' }));
    // Confirm modal Fire button
    await userEvent.click(await screen.findByRole('button', { name: /^Fire$/ }));
    await waitFor(() => expect(fire).toHaveBeenCalledWith('eid', 'submit', { foo: 'bar' }, 'tx-1'));
  });

  const stale = Object.assign(new Error('Request failed'), {
    isAxiosError: true,
    response: { status: 412, data: { status: 412, detail: 'entity was modified', properties: { errorCode: 'ENTITY_MODIFIED' } } },
  });

  it('says only what was checked when somebody else saved', async () => {
    const fireLoopback = vi.fn().mockRejectedValue(stale);
    vi.mocked(getWorkflowGateway).mockReturnValue({ loadWorkflow: vi.fn().mockResolvedValue(wfDoc) } as any);
    vi.mocked(getInstancesGateway).mockReturnValue({ fireLoopback } as any);
    renderIt({ entityId: 'eid', modelRef: { entityName: 'C', modelVersion: 1 }, workflowName: 'wf', entityBody: {}, currentState: 'NEW', ifMatch: 'tx-1' });
    await userEvent.click(await screen.findByRole('button', { name: 'loopback' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Fire$/ }));
    expect(await screen.findByText(/Somebody else saved this entity after you opened it\. cyoda-go refused your save, so nothing of theirs is overwritten\. Copy your changes, then reload the page to see what is stored now\./)).toBeInTheDocument();
    expect(screen.getAllByText('Somebody else saved first').length).toBeGreaterThan(0);
    expect(fireLoopback).toHaveBeenCalledWith('eid', {}, 'tx-1');
  });

  it('shows the detail of any other failure', async () => {
    const other = Object.assign(new Error('x'), { isAxiosError: true, response: { status: 400, data: { detail: 'bad field', properties: { errorCode: 'VALIDATION_FAILED' } } } });
    vi.mocked(getWorkflowGateway).mockReturnValue({ loadWorkflow: vi.fn().mockResolvedValue(wfDoc) } as any);
    vi.mocked(getInstancesGateway).mockReturnValue({ fireLoopback: vi.fn().mockRejectedValue(other) } as any);
    renderIt({ entityId: 'eid', modelRef: { entityName: 'C', modelVersion: 1 }, workflowName: 'wf', entityBody: {}, currentState: 'NEW', ifMatch: 'tx-1' });
    await userEvent.click(await screen.findByRole('button', { name: 'loopback' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Fire$/ }));
    expect(await screen.findByText(/bad field/)).toBeInTheDocument();
  });

  it('sends nothing without the version it loaded', async () => {
    vi.mocked(getWorkflowGateway).mockReturnValue({ loadWorkflow: vi.fn().mockResolvedValue(wfDoc) } as any);
    vi.mocked(getInstancesGateway).mockReturnValue({} as any);
    renderIt({ entityId: 'eid', modelRef: { entityName: 'C', modelVersion: 1 }, workflowName: 'wf', entityBody: {}, currentState: 'NEW' });
    expect(await screen.findByRole('button', { name: 'loopback' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'submit' })).toBeDisabled();
  });

  it('has the viewer read the entity again after a transition', async () => {
    const fire = vi.fn().mockResolvedValue(undefined);
    vi.mocked(getWorkflowGateway).mockReturnValue({ loadWorkflow: vi.fn().mockResolvedValue(wfDoc) } as unknown as ReturnType<typeof getWorkflowGateway>);
    vi.mocked(getInstancesGateway).mockReturnValue({ fireTransition: fire } as unknown as ReturnType<typeof getInstancesGateway>);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    render(
      <App>
        <QueryClientProvider client={client}>
          <TransitionList entityId="eid" modelRef={{ entityName: 'C', modelVersion: 1 }} workflowName="wf" entityBody={{}} currentState="NEW" ifMatch="tx-1" />
        </QueryClientProvider>
      </App>
    );
    await userEvent.click(await screen.findByRole('button', { name: 'submit' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Fire$/ }));
    await waitFor(() => expect(fire).toHaveBeenCalled());
    const keys = () => invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    await waitFor(() => expect(keys()).toEqual(expect.arrayContaining([
      ['entity', 'eid', 'latest'], ['entity', 'eid', 'changes'], ['entity', 'eid', 'events'],
    ])));
    // Not the whole entity: the versions read once stay.
    expect(keys()).not.toContainEqual(['entity', 'eid']);
  });
});
