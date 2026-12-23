import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { EntityAtTransactionModal } from '../EntityAtTransactionModal';
import { getInstancesGateway } from '../../../api/instances';

vi.mock('../../../api/instances', async () => {
  const actual = await vi.importActual<any>('../../../api/instances');
  return { ...actual, getInstancesGateway: vi.fn() };
});

vi.mock('@monaco-editor/react', () => ({
  default: ({ defaultValue }: { defaultValue?: string }) => (
    <div data-testid="json-editor">{defaultValue}</div>
  ),
}));

function renderIt(props: { open: boolean; entityId: string; transactionId: string }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <EntityAtTransactionModal {...props} onClose={() => {}} />
      </QueryClientProvider>
    </App>
  );
}

describe('EntityAtTransactionModal', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the entity body as JSON when loaded', async () => {
    vi.mocked(getInstancesGateway).mockReturnValue({
      load: vi.fn().mockResolvedValue({ data: { status: 'active' }, meta: {} }),
    } as any);
    renderIt({ open: true, entityId: 'eid', transactionId: 'tx1' });
    await waitFor(() => expect(screen.getByText(/status/)).toBeInTheDocument());
    expect(screen.getByText(/active/)).toBeInTheDocument();
  });

  it('shows a loading spinner while query is in flight', () => {
    vi.mocked(getInstancesGateway).mockReturnValue({
      load: vi.fn().mockReturnValue(new Promise(() => {})),
    } as any);
    renderIt({ open: true, entityId: 'eid', transactionId: 'tx1' });
    expect(document.querySelector('.ant-spin')).toBeTruthy();
  });

  it('does not fire the query when open=false', () => {
    const load = vi.fn();
    vi.mocked(getInstancesGateway).mockReturnValue({ load } as any);
    renderIt({ open: false, entityId: 'eid', transactionId: 'tx1' });
    expect(load).not.toHaveBeenCalled();
  });
});
