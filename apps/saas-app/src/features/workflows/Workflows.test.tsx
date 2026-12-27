import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { App } from 'antd';
import { Workflows } from './Workflows';
import { useEntityModelList, useWorkflowsList } from '../../api/queries';
import { checkAction, writeChecked } from './actions/runCheck';
import { Unstyled } from '../../components/__tests__/unstyled';

vi.mock('./actions/runCheck', async () => {
  const actual = await vi.importActual<typeof import('./actions/runCheck')>('./actions/runCheck');
  return { ...actual, checkAction: vi.fn(), writeChecked: vi.fn() };
});

vi.mock('../../api/queries', async () => {
  const actual = await vi.importActual<any>('../../api/queries');
  return {
    ...actual,
    useEntityModelList: vi.fn(),
    useWorkflowsList: vi.fn(),
  };
});

const Where = () => <p data-testid="at">{useLocation().pathname}</p>;
const CUSTOMER = { entityName: 'Customer', modelVersion: 1 };

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/models/Customer/1/workflows']}>
        <App>
          <Workflows modelRef={CUSTOMER} />
          <Where />
        </App>
      </MemoryRouter>
    </QueryClientProvider>,
    { wrapper: Unstyled },
  );
}

describe('Workflows', () => {
  beforeEach(() => {
    vi.mocked(useEntityModelList).mockReset();
    vi.mocked(useWorkflowsList).mockReset();
  });

  it('lists the workflows of its model, which is chosen elsewhere', async () => {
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

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Premium')).toBeInTheDocument();
    });
    expect(useWorkflowsList).toHaveBeenCalledWith(CUSTOMER);
    expect(screen.getByRole('heading', { level: 1, name: 'Workflows' })).toBeInTheDocument();
    expect(document.title).toBe('Customer 1 · Workflows');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText(/Select an entity model/)).toBeNull();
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

    renderPage();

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

    renderPage();

    await userEvent.click(screen.getByRole('button', { name: /^Rename$/ }));
    await waitFor(() => {
      expect(screen.getByText('Rename workflow "Premium"')).toBeInTheDocument();
      expect(screen.getByLabelText(/new name/i)).toHaveValue('Premium');
    });
  });
});

describe('Workflows: the actions on a workflow', () => {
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
    renderPage();
    const row = (await screen.findByText('Premium')).closest('tr')!;
    expect(screen.queryByRole('button', { name: /create new workflow/i })).not.toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Open' })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Open' }));
    expect(screen.getByTestId('at')).toHaveTextContent('/models/Customer/1/workflows/Premium');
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
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate workflow "Premium"' });
    expect(checkAction).toHaveBeenCalledWith(model, { kind: 'deactivate', name: 'Premium' });
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Deactivate "Premium"' }));
    expect(writeChecked).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Deactivated "Premium"')).toBeInTheDocument();
  });

  it('checks a copy under the name given', async () => {
    vi.mocked(checkAction).mockResolvedValue(passed('Premium'));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /^Duplicate$/ }));
    await userEvent.clear(screen.getByLabelText(/new name/i));
    await userEvent.type(screen.getByLabelText(/new name/i), 'Premium 2');
    await userEvent.click(screen.getByRole('button', { name: /^OK$/ }));
    expect(await screen.findByRole('dialog', { name: 'Copy workflow "Premium"' })).toBeInTheDocument();
    expect(checkAction).toHaveBeenCalledWith(model, { kind: 'copy', name: 'Premium', newName: 'Premium 2' });
  });

  it('checks a rename under the name given', async () => {
    vi.mocked(checkAction).mockResolvedValue(passed('Premium'));
    renderPage();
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
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /^Rename$/ }));
    expect(screen.getByLabelText(/new name/i)).toHaveValue('Premium');
    await userEvent.click(screen.getByRole('button', { name: /^OK$/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(checkAction).not.toHaveBeenCalled();
    expect(writeChecked).not.toHaveBeenCalled();
  });

  it('offers to import a workflow file, and no Delete', async () => {
    renderPage();
    await screen.findByText('Premium');
    expect(screen.queryByRole('button', { name: /^Delete$/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Import workflow' }));
    expect(await screen.findByRole('dialog', { name: 'Import a workflow' })).toBeInTheDocument();
    expect(screen.getByLabelText('Workflow file')).toBeInTheDocument();
  });

  it.each([
    ['another model', { entityName: 'a b', modelVersion: 2 }, '/models/a%20b/2/workflows'],
    ['this model', CUSTOMER, '/models/Customer/1/workflows'],
  ])('after an import into %s its workflows are shown', async (_, model, address) => {
    vi.mocked(useEntityModelList).mockReturnValue({
      data: [{ id: '1', modelName: 'Customer', modelVersion: 1 }, { id: '2', modelName: 'a b', modelVersion: 2 }],
      isLoading: false, isSuccess: true, isError: false,
    } as unknown as ReturnType<typeof useEntityModelList>);
    vi.mocked(checkAction).mockResolvedValue(passed('flow'));
    vi.mocked(writeChecked).mockResolvedValue();
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Import workflow' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import a workflow' });
    const picker = within(dialog).getByRole('combobox', { name: 'Model' });
    expect(picker).toHaveValue('Customer.1');
    await userEvent.clear(picker);
    await userEvent.type(picker, `${model.entityName}.${model.modelVersion}`);
    const text = JSON.stringify({ version: '1.5', name: 'flow', initialState: 'open', active: true, states: { open: {} } });
    await userEvent.upload(within(dialog).getByLabelText('Workflow file'), new File([text], 'flow.json', { type: 'application/json' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: /^Import/ }));
    expect(await screen.findByText(`Imported "flow" into ${model.entityName}.${model.modelVersion}`)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('at')).toHaveTextContent(address));
  });
});
