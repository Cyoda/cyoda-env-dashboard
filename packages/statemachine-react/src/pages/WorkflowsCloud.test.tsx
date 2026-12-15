import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { App } from 'antd';
import { WorkflowsCloud } from './WorkflowsCloud';
import { useEntityModelList, useWorkflowsList } from '../hooks/useStatemachine';
import { checkAction, writeChecked } from '../components/cloud-workflows/actions/runCheck';

vi.mock('../components/cloud-workflows/actions/runCheck', async () => {
  const actual = await vi.importActual<typeof import('../components/cloud-workflows/actions/runCheck')>('../components/cloud-workflows/actions/runCheck');
  return { ...actual, checkAction: vi.fn(), writeChecked: vi.fn() };
});

vi.mock('../hooks/useStatemachine', async () => {
  const actual = await vi.importActual<any>('../hooks/useStatemachine');
  return {
    ...actual,
    useEntityModelList: vi.fn(),
    useWorkflowsList: vi.fn(),
  };
});

function renderPage(initialPath: string = '/workflows') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <App>
          <WorkflowsCloud />
        </App>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('WorkflowsCloud', () => {
  beforeEach(() => {
    vi.mocked(useEntityModelList).mockReset();
    vi.mocked(useWorkflowsList).mockReset();
  });

  it('renders the model picker', () => {
    vi.mocked(useEntityModelList).mockReturnValue({
      data: [],
      isLoading: false,
      isSuccess: true,
      isError: false,
    } as any);
    vi.mocked(useWorkflowsList).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as any);

    renderPage();

    expect(screen.getByRole('combobox')).toBeInTheDocument();
  });

  it('initializes from ?entityName + ?modelVersion in the URL', async () => {
    vi.mocked(useEntityModelList).mockReturnValue({
      data: [],
      isLoading: false,
      isSuccess: true,
      isError: false,
    } as any);
    vi.mocked(useWorkflowsList).mockReturnValue({
      data: [
        { name: 'Premium', desc: undefined, active: true, initialState: 'draft' },
      ],
      isLoading: false,
    } as any);

    renderPage('/workflows?entityName=Customer&modelVersion=1');

    // The table should render because modelRef was read from the URL.
    await waitFor(() => {
      expect(screen.getByText('Premium')).toBeInTheDocument();
    });
    // Hook was called with the parsed modelRef.
    expect(useWorkflowsList).toHaveBeenCalledWith({ entityName: 'Customer', modelVersion: 1 });
  });

  it('does not render the table if the URL has no model ref', () => {
    vi.mocked(useEntityModelList).mockReturnValue({
      data: [],
      isLoading: false,
      isSuccess: true,
      isError: false,
    } as any);
    vi.mocked(useWorkflowsList).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as any);

    renderPage('/workflows');

    expect(screen.queryByText(/no workflows/i)).not.toBeInTheDocument();
  });

  it('passes null to useWorkflowsList when no model is selected', () => {
    vi.mocked(useEntityModelList).mockReturnValue({
      data: [],
      isLoading: false,
      isSuccess: true,
      isError: false,
    } as any);
    vi.mocked(useWorkflowsList).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as any);

    renderPage('/workflows');

    expect(useWorkflowsList).toHaveBeenCalledWith(null);
  });

  it('Duplicate row action opens the NameInputDialog', async () => {
    vi.mocked(useEntityModelList).mockReturnValue({
      data: [],
      isLoading: false,
      isSuccess: true,
      isError: false,
    } as any);
    vi.mocked(useWorkflowsList).mockReturnValue({
      data: [
        { name: 'Premium', desc: undefined, active: true, initialState: 'draft' },
      ],
      isLoading: false,
    } as any);

    renderPage('/workflows?entityName=Customer&modelVersion=1');

    await userEvent.click(screen.getByRole('button', { name: /^Duplicate$/ }));
    await waitFor(() => {
      expect(screen.getByText('Duplicate workflow "Premium"')).toBeInTheDocument();
    });
  });

  it('Rename row action opens the NameInputDialog with the source name pre-filled', async () => {
    vi.mocked(useEntityModelList).mockReturnValue({
      data: [],
      isLoading: false,
      isSuccess: true,
      isError: false,
    } as any);
    vi.mocked(useWorkflowsList).mockReturnValue({
      data: [
        { name: 'Premium', desc: undefined, active: true, initialState: 'draft' },
      ],
      isLoading: false,
    } as any);

    renderPage('/workflows?entityName=Customer&modelVersion=1');

    await userEvent.click(screen.getByRole('button', { name: /^Rename$/ }));
    await waitFor(() => {
      expect(screen.getByText('Rename workflow "Premium"')).toBeInTheDocument();
      expect(screen.getByLabelText(/new name/i)).toHaveValue('Premium');
    });
  });

  it('writes the picker selection back to the URL', async () => {
    vi.mocked(useEntityModelList).mockReturnValue({
      data: [
        { id: '1', modelName: 'Customer', modelVersion: 1, currentState: 'LOCKED' },
      ],
      isLoading: false,
      isSuccess: true,
      isError: false,
    } as any);
    vi.mocked(useWorkflowsList).mockReturnValue({
      data: [],
      isLoading: false,
      dataUpdatedAt: Date.now(),
    } as any);

    renderPage('/workflows');

    // Type into the picker to trigger AutoComplete's onChange path directly.
    // Clicking the option element does not always deliver the synthetic event
    // under jsdom because the dropdown portal is positioned offscreen.
    const combobox = screen.getByRole('combobox');
    await userEvent.click(combobox);
    await userEvent.type(combobox, 'Customer.1');

    // The picker invokes onChange, which calls setSearchParams. The next render
    // sees the URL state and re-invokes useWorkflowsList with the parsed modelRef.
    await waitFor(() => {
      expect(useWorkflowsList).toHaveBeenLastCalledWith({ entityName: 'Customer', modelVersion: 1 });
    });
  });

  it('returns null modelRef when only entityName is in the URL (malformed)', () => {
    vi.mocked(useEntityModelList).mockReturnValue({
      data: [],
      isLoading: false,
      isSuccess: true,
      isError: false,
    } as any);
    vi.mocked(useWorkflowsList).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as any);

    renderPage('/workflows?entityName=Customer');

    // Half-set URL params should NOT produce a modelRef.
    expect(useWorkflowsList).toHaveBeenCalledWith(null);
  });
});

describe('WorkflowsCloud: the actions on a workflow', () => {
  beforeEach(() => {
    vi.mocked(useEntityModelList).mockReturnValue(
      { data: [], isLoading: false, isSuccess: true, isError: false } as unknown as ReturnType<typeof useEntityModelList>,
    );
    vi.mocked(useWorkflowsList).mockReturnValue({
      data: [{ name: 'Premium', desc: undefined, active: true, initialState: 'draft' }],
      isLoading: false,
    } as unknown as ReturnType<typeof useWorkflowsList>);
  });

  it('offers no new workflow, and opens a workflow rather than edits it', async () => {
    renderPage('/workflows?entityName=Customer&modelVersion=1');
    const row = (await screen.findByText('Premium')).closest('tr')!;
    expect(screen.queryByRole('button', { name: /create new workflow/i })).not.toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Open' })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });

  const model = { entityName: 'Customer', modelVersion: 1 };
  const passed = (subject: string) => ({
    modelRef: model, stored: [],
    plan: { subject, activates: false, after: [], write: { importMode: 'MERGE' as const, workflows: [], stored: true } },
    verdict: { refusals: [], stuck: [] },
  });

  it('checks a deactivation first, and writes it when the person goes ahead', async () => {
    vi.mocked(checkAction).mockResolvedValue(passed('Premium'));
    vi.mocked(writeChecked).mockResolvedValue();
    renderPage('/workflows?entityName=Customer&modelVersion=1');
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate workflow "Premium"' });
    expect(checkAction).toHaveBeenCalledWith(model, { kind: 'deactivate', name: 'Premium' });
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Deactivate "Premium"' }));
    expect(writeChecked).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Deactivated "Premium"')).toBeInTheDocument();
  });

  it('checks a copy under the name given', async () => {
    vi.mocked(checkAction).mockResolvedValue(passed('Premium'));
    renderPage('/workflows?entityName=Customer&modelVersion=1');
    await userEvent.click(await screen.findByRole('button', { name: /^Duplicate$/ }));
    await userEvent.clear(screen.getByLabelText(/new name/i));
    await userEvent.type(screen.getByLabelText(/new name/i), 'Premium 2');
    await userEvent.click(screen.getByRole('button', { name: /^OK$/ }));
    expect(await screen.findByRole('dialog', { name: 'Copy workflow "Premium"' })).toBeInTheDocument();
    expect(checkAction).toHaveBeenCalledWith(model, { kind: 'copy', name: 'Premium', newName: 'Premium 2' });
  });

  it('checks a rename under the name given', async () => {
    vi.mocked(checkAction).mockResolvedValue(passed('Premium'));
    renderPage('/workflows?entityName=Customer&modelVersion=1');
    await userEvent.click(await screen.findByRole('button', { name: /^Rename$/ }));
    await userEvent.clear(screen.getByLabelText(/new name/i));
    await userEvent.type(screen.getByLabelText(/new name/i), 'Gold');
    await userEvent.click(screen.getByRole('button', { name: /^OK$/ }));
    expect(await screen.findByRole('dialog', { name: 'Rename workflow "Premium"' })).toBeInTheDocument();
    expect(checkAction).toHaveBeenCalledWith(model, { kind: 'rename', name: 'Premium', newName: 'Gold' });
  });

  it('closes the dialog, without a check, when a rename keeps the name', async () => {
    vi.mocked(checkAction).mockClear();
    vi.mocked(writeChecked).mockClear();
    renderPage('/workflows?entityName=Customer&modelVersion=1');
    await userEvent.click(await screen.findByRole('button', { name: /^Rename$/ }));
    expect(screen.getByLabelText(/new name/i)).toHaveValue('Premium');
    await userEvent.click(screen.getByRole('button', { name: /^OK$/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(checkAction).not.toHaveBeenCalled();
    expect(writeChecked).not.toHaveBeenCalled();
  });

  it('offers to import a workflow file, and no Delete', async () => {
    renderPage('/workflows?entityName=Customer&modelVersion=1');
    await screen.findByText('Premium');
    expect(screen.queryByRole('button', { name: /^Delete$/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Import workflow' }));
    expect(await screen.findByRole('dialog', { name: 'Import a workflow' })).toBeInTheDocument();
    expect(screen.getByLabelText('Workflow file')).toBeInTheDocument();
  });
});
