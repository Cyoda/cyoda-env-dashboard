import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { Instances } from '../Instances';
import { getInstancesGateway } from '../../../api/instances';

vi.mock('../../../api/instances', async () => {
  const actual = await vi.importActual<any>('../../../api/instances');
  return { ...actual, getInstancesGateway: vi.fn() };
});

function Where() {
  const location = useLocation();
  return <p>{`at ${location.pathname}${location.search}`}</p>;
}

function renderAt(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/instances" element={<Instances />} />
            <Route path="/instances/:id" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </App>,
  );
}

const mkPage = (items: any[], hasMore = false) => ({ items, hasMore });

describe('Instances — basic shell', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the heading and the model picker', () => {
    vi.mocked(getInstancesGateway).mockReturnValue({
      list: vi.fn().mockResolvedValue(mkPage([])),
      search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/instances');
    expect(screen.getByRole('heading', { name: /Instances/ })).toBeInTheDocument();
    // Model picker (combobox role)
    expect(screen.getByRole('combobox')).toBeInTheDocument();
  });

  it('with entityName + modelVersion in URL: calls list and renders one row per item', async () => {
    const list = vi.fn().mockResolvedValue(mkPage([
      { entityId: 'e1', entityName: 'Customer', modelVersion: 1, state: 'NEW' },
      { entityId: 'e2', entityName: 'Customer', modelVersion: 1, state: 'DONE' },
    ]));
    vi.mocked(getInstancesGateway).mockReturnValue({
      list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/instances?entityName=Customer&modelVersion=1');
    await waitFor(() => expect(screen.getByText('e1')).toBeInTheDocument());
    expect(screen.getByText('e2')).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ entityName: 'Customer', modelVersion: 1 }),
      expect.objectContaining({ pageSize: 20, pageNumber: 0 }),
    );
  });

  // Renders the Instances page with its antd table and model picker, styles included: about 3.5 s on a busy machine.
  it('opens an entity at its id alone: the entity names its model', async () => {
    const list = vi.fn().mockResolvedValue(mkPage([
      { entityId: 'e1', entityName: 'Customer', modelVersion: 1, state: 'NEW', currentWorkflowName: 'wf' },
    ]));
    vi.mocked(getInstancesGateway).mockReturnValue({
      list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/instances?entityName=Customer&modelVersion=1');
    await userEvent.click(await screen.findByRole('button', { name: 'Open' }));
    expect(await screen.findByText('at /instances/e1')).toBeInTheDocument();
  }, 20_000);

  it('Next page click increments pageNumber', async () => {
    const list = vi.fn().mockResolvedValue(mkPage([{ entityId: 'e1', entityName: 'Customer', modelVersion: 1, state: 'NEW' }], true));
    vi.mocked(getInstancesGateway).mockReturnValue({
      list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/instances?entityName=Customer&modelVersion=1');
    await waitFor(() => expect(screen.getByText('e1')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /Next/i }));
    await waitFor(() => {
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ entityName: 'Customer', modelVersion: 1 }),
        expect.objectContaining({ pageSize: 20, pageNumber: 1 }),
      );
    });
  });
});

describe('Instances — entity-IDs filter', () => {
  beforeEach(() => vi.clearAllMocks());

  it('typing IDs and clicking Search calls list with entityIds', async () => {
    const list = vi.fn().mockResolvedValue(mkPage([]));
    vi.mocked(getInstancesGateway).mockReturnValue({
      list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/instances?entityName=Customer&modelVersion=1');
    await waitFor(() => expect(list).toHaveBeenCalled());
    list.mockClear();
    await userEvent.type(screen.getByPlaceholderText(/Search by id/i), 'a, b, c');
    await userEvent.click(screen.getByRole('button', { name: /^Search$/i }));
    await waitFor(() => {
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ entityName: 'Customer', modelVersion: 1 }),
        expect.objectContaining({ entityIds: ['a', 'b', 'c'] }),
      );
    });
  });

  // Types 101 ids key by key into the Instances page, with antd's styles in the document: about 8 s on a busy machine.
  it('with >100 IDs: shows a banner and does NOT call list', async () => {
    const list = vi.fn().mockResolvedValue(mkPage([]));
    vi.mocked(getInstancesGateway).mockReturnValue({
      list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/instances?entityName=Customer&modelVersion=1');
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));   // initial load
    list.mockClear();
    const ids = Array.from({ length: 101 }, (_, i) => `id-${i}`).join(',');
    await userEvent.type(screen.getByPlaceholderText(/Search by id/i), ids);
    await userEvent.click(screen.getByRole('button', { name: /^Search$/i }));
    expect(await screen.findByText(/Too many IDs/i)).toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  }, 20_000);
});
