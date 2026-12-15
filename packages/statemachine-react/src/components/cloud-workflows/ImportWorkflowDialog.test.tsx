import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ImportWorkflowDialog } from './ImportWorkflowDialog';
import { checkAction, writeChecked, type Checked } from './actions/runCheck';
import { useEntityModelList } from '../../hooks/useStatemachine';
import type { WorkflowDoc } from '../../gateways';

vi.mock('./actions/runCheck', async () => {
  const actual = await vi.importActual<typeof import('./actions/runCheck')>('./actions/runCheck');
  return { ...actual, checkAction: vi.fn(), writeChecked: vi.fn() };
});
vi.mock('../../hooks/useStatemachine', async () => {
  const actual = await vi.importActual<typeof import('../../hooks/useStatemachine')>('../../hooks/useStatemachine');
  return { ...actual, useEntityModelList: vi.fn() };
});

const model = { entityName: 'Order', modelVersion: 1 };
const stored: WorkflowDoc = {
  version: '1.5', name: 'orders', initialState: 'Open', active: true,
  states: { Open: { transitions: [{ name: 'ship', next: 'Shipped', manual: true }] }, Shipped: {} },
};
const fileOf = (doc: object | string) => new File([typeof doc === 'string' ? doc : JSON.stringify(doc)], 'wf.json');

function renderDialog() {
  const onDone = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ImportWorkflowDialog open initialModel={model} onDone={onDone} onCancel={vi.fn()} />
    </QueryClientProvider>,
  );
  return { onDone };
}

const chooseFile = (file: File) => userEvent.upload(screen.getByLabelText('Workflow file'), file);

describe('ImportWorkflowDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useEntityModelList).mockReturnValue(
      { data: [{ id: '1', modelName: 'Order', modelVersion: 1 }], isLoading: false, isError: false } as unknown as ReturnType<typeof useEntityModelList>,
    );
    vi.mocked(checkAction).mockImplementation(async (modelRef) => ({
      modelRef,
      stored: [stored],
      plan: { subject: 'orders', activates: true, after: [], write: { importMode: 'MERGE', workflows: [], stored: false } },
      verdict: { refusals: [], stuck: [] },
    }) as Checked);
    vi.mocked(writeChecked).mockResolvedValue();
  });

  it('refuses a file it cannot take, before any check', async () => {
    renderDialog();
    await chooseFile(fileOf('{"version":"1.0","name":"orders","states":{}}'));
    expect(await screen.findByText('The workflow\'s schema version is "1.0"; cyoda-go takes 1.1 to 1.5.')).toBeInTheDocument();
    await chooseFile(fileOf('not json'));
    expect(await screen.findByText(/^The file is not valid JSON/)).toBeInTheDocument();
    expect(checkAction).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Import/ })).not.toBeInTheDocument();
  });

  it('shows what the file changes against the stored workflow, checks it and imports it', async () => {
    const { onDone } = renderDialog();
    const next = { ...stored, states: { Open: { transitions: [{ name: 'close', next: 'Closed', manual: true }] }, Closed: {} } };
    await chooseFile(fileOf(next));

    expect(await screen.findByText('It replaces the stored workflow "orders" of Order.1, in its place.')).toBeInTheDocument();
    expect(screen.getByText('States added: "Closed"')).toBeInTheDocument();
    expect(screen.getByText('States removed: "Shipped"')).toBeInTheDocument();
    expect(screen.getByText('Transitions added: "Open: close"')).toBeInTheDocument();
    expect(screen.getByText('Transitions removed: "Open: ship"')).toBeInTheDocument();
    expect(checkAction).toHaveBeenCalledWith(model, { kind: 'import', workflow: next });

    await userEvent.click(screen.getByRole('button', { name: 'Import "orders"' }));
    expect(writeChecked).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(model, 'orders');
  });

  it('says a workflow is new', async () => {
    renderDialog();
    await chooseFile(fileOf({ ...stored, name: 'returns' }));
    expect(await screen.findByText('"returns" is new in Order.1. It is added after the model\'s other workflows.')).toBeInTheDocument();
  });

  it('names the file\'s own cycles of automatic transitions', async () => {
    renderDialog();
    const looping = {
      ...stored,
      states: {
        Open: { transitions: [{ name: 'a', next: 'Wait', manual: false }] },
        Wait: { transitions: [{ name: 'b', next: 'Open', manual: false, schedule: { delayMs: 1000 } }] },
      },
    };
    await chooseFile(fileOf(looping));
    expect(await screen.findByText('Open → Wait → Open')).toBeInTheDocument();
    expect(screen.getByText(/cyoda-go refuses such a workflow unless an import allows cycles, which this one does not/)).toBeInTheDocument();
  });
});
