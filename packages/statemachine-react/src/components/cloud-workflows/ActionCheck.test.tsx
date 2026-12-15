import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ActionCheck } from './ActionCheck';
import { CheckIncompleteError, WorkflowsChangedError, checkAction, writeChecked, type Checked } from './actions/runCheck';
import type { Verdict, WorkflowAction } from './actions/check';

vi.mock('./actions/runCheck', async () => {
  const actual = await vi.importActual<typeof import('./actions/runCheck')>('./actions/runCheck');
  return { ...actual, checkAction: vi.fn(), writeChecked: vi.fn() };
});

const model = { entityName: 'Order', modelVersion: 1 };
const action: WorkflowAction = { kind: 'deactivate', name: 'orders' };

function checked(verdict: Verdict): Checked {
  return {
    modelRef: model,
    stored: [],
    plan: { subject: 'orders', activates: false, after: [], write: { importMode: 'MERGE', workflows: [], stored: true } },
    verdict,
  };
}

function renderCheck(extra: Partial<React.ComponentProps<typeof ActionCheck>> = {}) {
  const onDone = vi.fn();
  const onCancel = vi.fn();
  render(<ActionCheck modelRef={model} action={action} goLabel='Deactivate "orders"' onDone={onDone} onCancel={onCancel} {...extra} />);
  return { onDone, onCancel };
}

const goButton = () => screen.getByRole('button', { name: 'Deactivate "orders"' });

describe('ActionCheck', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(writeChecked).mockResolvedValue();
  });

  it('says the check passed and writes when the person goes ahead', async () => {
    vi.mocked(checkAction).mockResolvedValue(checked({ refusals: [], stuck: [] }));
    const { onDone } = renderCheck();
    expect(await screen.findByText('Checked: no entity would be left in a state its workflow does not declare.')).toBeInTheDocument();
    expect(checkAction).toHaveBeenCalledWith(model, action);
    await userEvent.click(goButton());
    expect(writeChecked).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalled();
  });

  it('gives the reason for a refusal and no way to go ahead', async () => {
    vi.mocked(checkAction).mockResolvedValue(checked({ refusals: [{ kind: 'no-active', already: false }], stuck: [] }));
    renderCheck();
    expect(await screen.findByText('This cannot be done')).toBeInTheDocument();
    expect(screen.getByText(/No active workflow would be left in this model/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deactivate "orders"' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('says so when the model has no active workflow already', async () => {
    vi.mocked(checkAction).mockResolvedValue(checked({ refusals: [{ kind: 'no-active', already: true }], stuck: [] }));
    renderCheck();
    expect(await screen.findByText(
      'This model has no active workflow, so cyoda-go runs every entity on its default workflow. Activate one of its workflows first, or import an active one.',
    )).toBeInTheDocument();
    expect(screen.queryByText(/would be left/)).not.toBeInTheDocument();
  });

  it('names a workflow that would never be chosen, and the one before it', async () => {
    vi.mocked(checkAction).mockResolvedValue(checked({ refusals: [{ kind: 'never-chosen', workflow: 'orders', catchAll: 'all' }], stuck: [] }));
    renderCheck();
    expect(await screen.findByText(/"orders" would be active but never chosen: "all" comes before it, is active and has no criterion/)).toBeInTheDocument();
  });

  it('warns about stuck entities with their numbers, and goes ahead only on the exact name', async () => {
    vi.mocked(checkAction).mockResolvedValue(checked({
      refusals: [],
      stuck: [{ workflow: 'orders', state: 'Shipped', count: 3 }, { workflow: null, state: 'Open', count: 1 }],
    }));
    renderCheck();
    expect(await screen.findByText('Entities would be stuck; some of them may be stuck already')).toBeInTheDocument();
    expect(screen.getByText('3 entities of workflow "orders" in state "Shipped"')).toBeInTheDocument();
    expect(screen.getByText('1 entity of cyoda-go\'s default workflow in state "Open"')).toBeInTheDocument();
    expect(screen.getByText(/keep the old states in the workflow and move the entities out of them first, as part of a planned change/)).toBeInTheDocument();
    expect(screen.queryByText(/^Checked:/)).not.toBeInTheDocument();

    const name = screen.getByRole('textbox', { name: 'workflow name' });
    expect(goButton()).toBeDisabled();
    for (const wrong of ['order', 'Orders', 'orders ', ' orders']) {
      await userEvent.clear(name);
      await userEvent.type(name, wrong);
      expect(goButton()).toBeDisabled();
    }
    await userEvent.clear(name);
    await userEvent.type(name, 'orders');
    expect(goButton()).toBeEnabled();
    await userEvent.click(goButton());
    expect(writeChecked).toHaveBeenCalledTimes(1);
  });

  it('says what it could not check and goes ahead only on a confirmation that names it', async () => {
    vi.mocked(checkAction).mockResolvedValue(checked({
      refusals: [], stuck: [], notChecked: { functionIn: 'vip', workflows: ['orders', null] },
    }));
    renderCheck();
    expect(await screen.findByText(
      'The criterion of "vip" holds a function condition, which cyoda-go cannot count. So the entities of "orders" and cyoda-go\'s default workflow were not checked.',
    )).toBeInTheDocument();
    expect(goButton()).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Go ahead without checking the entities of "orders" and cyoda-go\'s default workflow' }));
    expect(goButton()).toBeEnabled();
  });

  it('does not write when the check could not be completed', async () => {
    vi.mocked(checkAction).mockRejectedValueOnce(new CheckIncompleteError('Network Error'));
    renderCheck();
    expect(await screen.findByText('The check could not be completed: Network Error')).toBeInTheDocument();
    expect(screen.getByText('Nothing was changed.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deactivate "orders"' })).not.toBeInTheDocument();

    vi.mocked(checkAction).mockResolvedValueOnce(checked({ refusals: [], stuck: [] }));
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText(/^Checked:/)).toBeInTheDocument();
    expect(writeChecked).not.toHaveBeenCalled();
  });

  it('stops when the workflows changed since the check, and checks again on request', async () => {
    vi.mocked(checkAction).mockResolvedValue(checked({ refusals: [], stuck: [] }));
    vi.mocked(writeChecked).mockRejectedValueOnce(new WorkflowsChangedError());
    const { onDone } = renderCheck();
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate "orders"' }));
    expect(await screen.findByText('The workflows of this model changed since the check. Nothing was written. Check again.')).toBeInTheDocument();
    expect(goButton()).toBeDisabled();
    expect(onDone).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(checkAction).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: 'Deactivate "orders"' })).toBeEnabled();
  });

  it('shows cyoda-go\'s refusal of the write', async () => {
    vi.mocked(checkAction).mockResolvedValue(checked({ refusals: [], stuck: [] }));
    vi.mocked(writeChecked).mockRejectedValueOnce(new Error('cyoda-go did not take the change: VALIDATION_FAILED'));
    const { onDone } = renderCheck();
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate "orders"' }));
    expect(await screen.findByText('cyoda-go did not take the change: VALIDATION_FAILED')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('keeps its check and the name typed when the page around it renders again', async () => {
    vi.mocked(checkAction).mockResolvedValue(checked({ refusals: [], stuck: [{ workflow: 'orders', state: 'Shipped', count: 3 }] }));
    const props = { action, goLabel: 'Deactivate "orders"', onDone: vi.fn(), onCancel: vi.fn() };
    const { rerender } = render(<ActionCheck modelRef={{ ...model }} {...props} />);
    await userEvent.type(await screen.findByRole('textbox', { name: 'workflow name' }), 'orders');
    rerender(<ActionCheck modelRef={{ ...model }} {...props} />);
    expect(screen.getByRole('textbox', { name: 'workflow name' })).toHaveValue('orders');
    expect(checkAction).toHaveBeenCalledTimes(1);
  });

  it('shows what the caller describes about the checked action', async () => {
    vi.mocked(checkAction).mockResolvedValue(checked({ refusals: [], stuck: [] }));
    renderCheck({ describe: (c) => <p>About {c.plan.subject}</p> });
    expect(await screen.findByText('About orders')).toBeInTheDocument();
  });
});
