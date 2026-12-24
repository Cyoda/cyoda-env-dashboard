import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ImportWorkflowDialog } from './ImportWorkflowDialog';
import { checkAction, writeChecked, type Checked } from './actions/runCheck';
import { readWorkflowFile } from './actions/importFile';
import { useEntityModelList } from '../../api/queries';
import type { WorkflowDoc } from '../../api/workflows';

vi.mock('./actions/runCheck', async () => {
  const actual = await vi.importActual<typeof import('./actions/runCheck')>('./actions/runCheck');
  return { ...actual, checkAction: vi.fn(), writeChecked: vi.fn() };
});
vi.mock('./actions/importFile', async () => {
  const actual = await vi.importActual<typeof import('./actions/importFile')>('./actions/importFile');
  return { ...actual, readWorkflowFile: vi.fn(actual.readWorkflowFile) };
});
vi.mock('../../api/queries', async () => {
  const actual = await vi.importActual<typeof import('../../api/queries')>('../../api/queries');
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

  it('names the file\'s own cycles of automatic transitions, and imports it only when they are confirmed', async () => {
    const { onDone } = renderDialog();
    const looping = {
      ...stored,
      states: {
        Open: { transitions: [{ name: 'a', next: 'Wait', manual: false }, { name: 'c', next: 'Done', manual: false }] },
        Wait: { transitions: [{ name: 'b', next: 'Open', manual: false, schedule: { delayMs: 1000 } }] },
        Done: { transitions: [{ name: 'again', next: 'Done', manual: false }] },
      },
    };
    await chooseFile(fileOf(looping));
    expect(await screen.findByText('Open → Wait → Open')).toBeInTheDocument();
    expect(screen.getByText('Done → Done')).toBeInTheDocument();
    expect(screen.getByText(/cyoda-go takes such a workflow only from an import that allows cycles/)).toBeInTheDocument();

    const go = await screen.findByRole('button', { name: 'Import "orders"' });
    expect(go).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Import "orders" with the cycles Open → Wait → Open and Done → Done' }));
    expect(go).toBeEnabled();
    await userEvent.click(go);
    expect(writeChecked).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(model, 'orders');
  });

  it('names every state of cycles that share states, as one path back to where it started', async () => {
    renderDialog();
    const sharing = {
      ...stored,
      states: {
        Open: { transitions: [{ name: 'a', next: 'Wait', manual: false }] },
        Wait: { transitions: [{ name: 'b', next: 'Check', manual: false }, { name: 'c', next: 'Open', manual: false }] },
        Check: { transitions: [{ name: 'd', next: 'Wait', manual: false }] },
      },
    };
    await chooseFile(fileOf(sharing));
    expect(await screen.findByText('Open → Wait → Check → Wait → Open')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Import "orders" with the cycle Open → Wait → Check → Wait → Open' })).toBeInTheDocument();
  });

  // Reads two files into the antd dialog, one held back, styles included: about 3 s on a busy machine.
  it('does not carry a confirmation over to a file chosen while it was being read', async () => {
    const looping = (name: string) => ({
      ...stored, name, states: { Open: { transitions: [{ name: 'again', next: 'Open', manual: false }] } },
    });
    renderDialog();
    await chooseFile(fileOf(looping('first')));
    const first = await screen.findByRole('checkbox', { name: 'Import "first" with the cycle Open → Open' });

    let finishSecond: (doc: WorkflowDoc) => void = () => {};
    vi.mocked(readWorkflowFile).mockImplementationOnce(() => new Promise((resolve) => { finishSecond = resolve; }));
    await chooseFile(fileOf(looping('second')));
    // The first file is still shown while the second one is read; its box is ticked then.
    await userEvent.click(first);
    expect(first).toBeChecked();
    finishSecond(looping('second') as WorkflowDoc);

    const second = await screen.findByRole('checkbox', { name: 'Import "second" with the cycle Open → Open' });
    expect(second).not.toBeChecked();
    expect(await screen.findByRole('button', { name: 'Import "second"' })).toBeDisabled();
  }, 20_000);

  it('asks for no confirmation of a file without such a cycle', async () => {
    renderDialog();
    await chooseFile(fileOf(stored));
    expect(await screen.findByRole('button', { name: 'Import "orders"' })).toBeEnabled();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('Cycles of automatic transitions')).not.toBeInTheDocument();
  });

  it('names a processor whose attachEntity the file changes', async () => {
    const withProcessor = (config: object) => ({
      ...stored,
      states: { ...stored.states, Open: { transitions: [{ name: 'ship', next: 'Shipped', manual: true, processors: [{ type: 'externalized', name: 'notify', config }] }] } },
    });
    vi.mocked(checkAction).mockImplementation(async (modelRef) => ({
      modelRef,
      stored: [withProcessor({ calculationNodesTags: 'mail' }) as WorkflowDoc],
      plan: { subject: 'orders', activates: true, after: [], write: { importMode: 'MERGE', workflows: [], stored: false } },
      verdict: { refusals: [], stuck: [] },
    }) as Checked);
    renderDialog();
    await chooseFile(fileOf(withProcessor({ calculationNodesTags: 'mail' })));
    expect(await screen.findByText('Processor "notify" on "Open: ship": attachEntity from false to true')).toBeInTheDocument();
    expect(screen.getByText('A processor without attachEntity in the file gets attachEntity true.')).toBeInTheDocument();
  });

  it('says nothing changes for a file that writes out the attachEntity false the stored workflow leaves out', async () => {
    const withProcessor = (config: object) => ({
      ...stored,
      states: { ...stored.states, Open: { transitions: [{ name: 'ship', next: 'Shipped', manual: true, processors: [{ type: 'externalized', name: 'notify', config }] }] } },
    });
    vi.mocked(checkAction).mockImplementation(async (modelRef) => ({
      modelRef,
      stored: [withProcessor({ calculationNodesTags: 'mail' }) as WorkflowDoc],
      plan: { subject: 'orders', activates: true, after: [], write: { importMode: 'MERGE', workflows: [], stored: false } },
      verdict: { refusals: [], stuck: [] },
    }) as Checked);
    renderDialog();
    await chooseFile(fileOf(withProcessor({ attachEntity: false, calculationNodesTags: 'mail' })));
    expect(await screen.findByText('States, transitions, criterion and active stay as they are.')).toBeInTheDocument();
  });

  it('keeps the file chosen last when the read of an earlier one ends after it', async () => {
    let finishFirst: (doc: WorkflowDoc) => void = () => {};
    vi.mocked(readWorkflowFile).mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }));
    renderDialog();
    await chooseFile(fileOf({ ...stored, name: 'first' }));
    await chooseFile(fileOf({ ...stored, name: 'second' }));
    expect(await screen.findByRole('button', { name: 'Import "second"' })).toBeInTheDocument();
    finishFirst({ ...stored, name: 'first' });
    await new Promise((r) => setTimeout(r, 0));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import "second"' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Import "first"' })).not.toBeInTheDocument();
    expect(checkAction).not.toHaveBeenCalledWith(model, expect.objectContaining({ workflow: expect.objectContaining({ name: 'first' }) }));
  });
});
