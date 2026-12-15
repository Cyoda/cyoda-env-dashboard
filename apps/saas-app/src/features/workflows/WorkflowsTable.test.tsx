import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { WorkflowsTable } from './WorkflowsTable';
import type { WorkflowSummary } from '../../api/workflows';

function renderWithApp(node: React.ReactNode) {
  return render(<App>{node}</App>);
}

const sampleSummaries: WorkflowSummary[] = [
  { name: 'Premium', desc: 'Premium customers', active: true, initialState: 'draft' },
  { name: 'Standard', desc: undefined, active: false, initialState: 'pending' },
];

const baseProps = {
  workflows: sampleSummaries,
  loading: false,
  onEdit: vi.fn(),
  onDuplicate: vi.fn(),
  onRename: vi.fn(),
  onDeactivate: vi.fn(),
  onActivate: vi.fn(),
};

describe('WorkflowsTable', () => {
  beforeEach(() => {
    baseProps.onEdit = vi.fn();
    baseProps.onDuplicate = vi.fn();
    baseProps.onRename = vi.fn();
    baseProps.onDeactivate = vi.fn();
    baseProps.onActivate = vi.fn();
  });

  it('renders one row per workflow with name, description, active status, initial state', () => {
    renderWithApp(<WorkflowsTable {...baseProps} />);

    expect(screen.getByText('Premium')).toBeInTheDocument();
    expect(screen.getByText('Premium customers')).toBeInTheDocument();
    expect(screen.getByText('Standard')).toBeInTheDocument();
    expect(screen.getByText('draft')).toBeInTheDocument();
    expect(screen.getByText('pending')).toBeInTheDocument();
  });

  it('renders an empty placeholder when workflows is empty', () => {
    renderWithApp(<WorkflowsTable {...baseProps} workflows={[]} />);
    expect(screen.getByText(/no workflows/i)).toBeInTheDocument();
  });

  it('Open button click invokes onEdit with the row name', async () => {
    renderWithApp(<WorkflowsTable {...baseProps} />);

    const openButtons = screen.getAllByRole('button', { name: /^Open$/ });
    await userEvent.click(openButtons[0]);

    expect(baseProps.onEdit).toHaveBeenCalledWith('Premium');
  });

  it('Duplicate button click invokes onDuplicate', async () => {
    renderWithApp(<WorkflowsTable {...baseProps} />);

    const buttons = screen.getAllByRole('button', { name: /^Duplicate$/ });
    await userEvent.click(buttons[1]); // Standard's Duplicate

    expect(baseProps.onDuplicate).toHaveBeenCalledWith('Standard');
  });

  it('Rename button click invokes onRename', async () => {
    renderWithApp(<WorkflowsTable {...baseProps} />);

    const buttons = screen.getAllByRole('button', { name: /^Rename$/ });
    await userEvent.click(buttons[0]);

    expect(baseProps.onRename).toHaveBeenCalledWith('Premium');
  });

  it('shows Deactivate for active workflow and Activate for inactive', async () => {
    renderWithApp(<WorkflowsTable {...baseProps} />);

    // Premium is active → has Deactivate
    expect(screen.getAllByRole('button', { name: /^Deactivate$/ })).toHaveLength(1);
    // Standard is inactive → has Activate
    expect(screen.getAllByRole('button', { name: /^Activate$/ })).toHaveLength(1);
  });

  it('Deactivate button invokes onDeactivate; Activate invokes onActivate', async () => {
    const fixture: WorkflowSummary[] = [
      { name: 'Premium', desc: 'Premium customers', active: true, initialState: 'draft' },
      { name: 'AnotherActive', desc: undefined, active: true, initialState: 'pending' },
    ];
    renderWithApp(<WorkflowsTable {...baseProps} workflows={fixture} />);

    // Both rows are active; both have Deactivate.
    const deactivateButtons = screen.getAllByRole('button', { name: /^Deactivate$/ });
    expect(deactivateButtons).toHaveLength(2);
    await userEvent.click(deactivateButtons[0]);
    expect(baseProps.onDeactivate).toHaveBeenCalledWith('Premium');
  });

  it('Activate button invokes onActivate on an inactive workflow', async () => {
    renderWithApp(<WorkflowsTable {...baseProps} />);

    // Standard is inactive in the default sampleSummaries. Activate is always enabled.
    await userEvent.click(screen.getByRole('button', { name: /^Activate$/ }));
    expect(baseProps.onActivate).toHaveBeenCalledWith('Standard');
  });

  it('does not show the empty placeholder while loading=true with no data', () => {
    renderWithApp(<WorkflowsTable {...baseProps} workflows={[]} loading />);
    // The Empty placeholder must NOT short-circuit while data is in flight,
    // so the user sees the loading state instead of "No workflows" flashing.
    expect(screen.queryByText(/no workflows in this model/i)).not.toBeInTheDocument();
  });

  it('offers no Delete: an inactive copy does no harm, and a deployment cleans up', () => {
    renderWithApp(<WorkflowsTable {...baseProps} />);
    expect(screen.queryByRole('button', { name: /^Delete$/ })).not.toBeInTheDocument();
  });

  it('lets the only active workflow be deactivated, for the check to refuse with its reason', async () => {
    const onDeactivate = vi.fn();
    renderWithApp(<WorkflowsTable {...baseProps} workflows={sampleSummaries.slice(0, 1)} onDeactivate={onDeactivate} />);
    await userEvent.click(screen.getByRole('button', { name: /^Deactivate$/ }));
    expect(onDeactivate).toHaveBeenCalledWith('Premium');
  });
});
