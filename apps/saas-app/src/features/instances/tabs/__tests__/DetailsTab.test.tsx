import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { DetailsTab } from '../DetailsTab';
import { getWorkflowGateway } from '../../../../api/workflows';
import { getInstancesGateway } from '../../../../api/instances';
import { keepsNumbers, parseKeepingNumbers } from '../../../../api/exactJson';
import userEvent from '@testing-library/user-event';

vi.mock('../../../../api/exactJson', async () => {
  const actual = await vi.importActual<any>('../../../../api/exactJson');
  return { ...actual, keepsNumbers: vi.fn(() => true) };
});

vi.mock('../../../../api/workflows', async () => {
  const actual = await vi.importActual<any>('../../../../api/workflows');
  return { ...actual, getWorkflowGateway: vi.fn() };
});
vi.mock('../../../../api/instances', async () => {
  const actual = await vi.importActual<typeof import('../../../../api/instances')>('../../../../api/instances');
  return { ...actual, getInstancesGateway: vi.fn() };
});

vi.mock('@monaco-editor/react', () => ({
  default: ({ defaultValue, onChange, options }: { defaultValue?: string; onChange?: (t: string) => void; options?: { readOnly?: boolean } }) => (
    <div data-testid="json-editor" data-readonly={String(options?.readOnly)}>
      {defaultValue}
      <button onClick={() => onChange?.((defaultValue ?? '').replace('"a"', '"b"'))}>edit-name</button>
      {['null', '5', '"x"', '[1]'].map((t) => (
        <button key={t} onClick={() => onChange?.(t)}>{`set-${t}`}</button>
      ))}
    </div>
  ),
}));

function renderIt(props: { entityId: string; modelRef: any; workflowName: string }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <DetailsTab {...props} />
      </QueryClientProvider>
    </App>
  );
}

describe('DetailsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(keepsNumbers).mockReturnValue(true);
  });

  it('renders standard fields from the loaded entity meta', async () => {
    vi.mocked(getInstancesGateway).mockReturnValue({
      load: vi.fn().mockResolvedValue({
        data: { color: 'red' },
        meta: { id: 'eid', state: 'NEW', creationDate: '2026-04-01T00:00:00Z' },
      }),
    } as any);
    vi.mocked(getWorkflowGateway).mockReturnValue({
      loadWorkflow: vi.fn().mockResolvedValue({
        version: '1.0', name: 'wf', initialState: 'NEW',
        states: { NEW: { transitions: [] } },
      }),
    } as any);
    renderIt({ entityId: 'eid', modelRef: { entityName: 'C', modelVersion: 1 }, workflowName: 'wf' });
    await waitFor(() => expect(screen.getByText('eid')).toBeInTheDocument());
    expect(screen.getByText('NEW')).toBeInTheDocument();
    expect(screen.getByText(/2026-04-01/)).toBeInTheDocument();
    expect(screen.getByText(/color/)).toBeInTheDocument();
    expect(screen.getByText(/red/)).toBeInTheDocument();
  });

  const bigEntity = '{"big":12345678901234567890,"name":"a"}';
  const workflow = {
    version: '1.0', name: 'wf', initialState: 'NEW',
    states: { NEW: { transitions: [] } },
  };

  it('sends a long number unchanged after another field was edited', async () => {
    const fireLoopback = vi.fn().mockResolvedValue(undefined);
    vi.mocked(getInstancesGateway).mockReturnValue({
      load: vi.fn().mockResolvedValue({ data: parseKeepingNumbers(bigEntity), meta: { id: 'eid', state: 'NEW', transactionId: 'tx-1' } }),
      fireLoopback,
    } as any);
    vi.mocked(getWorkflowGateway).mockReturnValue({ loadWorkflow: vi.fn().mockResolvedValue(workflow) } as any);
    renderIt({ entityId: 'eid', modelRef: { entityName: 'C', modelVersion: 1 }, workflowName: 'wf' });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'edit-name' }));
    await user.click(await screen.findByRole('button', { name: 'loopback' }));
    await user.click(await screen.findByRole('button', { name: 'Fire' }));
    await waitFor(() => expect(fireLoopback).toHaveBeenCalled());
    expect(JSON.stringify(fireLoopback.mock.calls[0][1])).toBe('{"big":12345678901234567890,"name":"b"}');
    expect(fireLoopback.mock.calls[0][2]).toBe('tx-1');
  });

  it('offers no editing or transition when the browser cannot keep numbers', async () => {
    vi.mocked(keepsNumbers).mockReturnValue(false);
    vi.mocked(getInstancesGateway).mockReturnValue({
      load: vi.fn().mockResolvedValue({ data: { name: 'a' }, meta: { id: 'eid', state: 'NEW' } }),
    } as any);
    vi.mocked(getWorkflowGateway).mockReturnValue({ loadWorkflow: vi.fn().mockResolvedValue(workflow) } as any);
    renderIt({ entityId: 'eid', modelRef: { entityName: 'C', modelVersion: 1 }, workflowName: 'wf' });
    expect(await screen.findByText(/cannot keep long numbers exact/)).toBeInTheDocument();
    expect(screen.getByText(/Long numbers may be shown rounded\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'loopback' })).toBeNull();
    expect(screen.getByTestId('json-editor')).toHaveAttribute('data-readonly', 'true');
  });

  it.each(['null', '5', '"x"', '[1]'])('treats the valid JSON %s that is no object like invalid JSON', async (text) => {
    const fireLoopback = vi.fn().mockResolvedValue(undefined);
    vi.mocked(getInstancesGateway).mockReturnValue({
      load: vi.fn().mockResolvedValue({ data: parseKeepingNumbers(bigEntity), meta: { id: 'eid', state: 'NEW', transactionId: 'tx-1' } }),
      fireLoopback,
    } as any);
    vi.mocked(getWorkflowGateway).mockReturnValue({ loadWorkflow: vi.fn().mockResolvedValue(workflow) } as any);
    renderIt({ entityId: 'eid', modelRef: { entityName: 'C', modelVersion: 1 }, workflowName: 'wf' });
    await userEvent.click(await screen.findByRole('button', { name: `set-${text}` }));
    expect(await screen.findByText('An entity is a JSON object — fix to enable transitions')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'loopback' })).toBeDisabled();
  });
});
