import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../api/axios', () => ({ default: { get } }));

import { queryKeys } from '../../api/queries';
import { ModelScreen } from '../ModelScreen';

const item = (modelName: string, modelVersion: number) => ({ id: modelName, modelName, modelVersion, currentState: 'LOCKED' });

function setup(at: string, before?: unknown[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  // Read a while ago, on another page.
  if (before) client.setQueryData(queryKeys.entityModelList(), before, { updatedAt: Date.now() - 1000 });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <ModelScreen>{(ref) => <p>{`screen of ${JSON.stringify(ref)}`}</p>}</ModelScreen>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const SCREEN = 'screen of {"entityName":"Order","modelVersion":9}';

describe('ModelScreen', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('shows the screen of a model the environment has', async () => {
    get.mockResolvedValue({ data: [item('Order', 9)] });
    setup('/models/Order/9/entities');
    expect(await screen.findByText(SCREEN)).toBeInTheDocument();
  });

  it('shows it at once, and reads nothing, when the list has it already', () => {
    setup('/models/Order/9/entities', [item('Order', 9)]);
    expect(screen.getByText(SCREEN)).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });

  it('says when it has none, once, after it read the list', async () => {
    get.mockResolvedValue({ data: [item('Order', 8), item('order', 9)] });
    setup('/models/Order/9/entities');
    expect(await screen.findByText('This environment has no model Order 9.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All models' })).toHaveAttribute('href', '/models');
    expect(screen.queryByText(SCREEN)).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('reads an older list again before it says so: the model may be new', async () => {
    get.mockResolvedValue({ data: [item('Order', 9)] });
    setup('/models/Order/9/entities', [item('Order', 8)]);
    expect(screen.queryByText(/has no model/)).toBeNull();
    expect(await screen.findByText(SCREEN)).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it.each([[undefined], [[item('Order', 8)]]])('shows the screen when the list cannot be read: %j before', async (before) => {
    get.mockRejectedValue(new Error('down'));
    setup('/models/Order/9/entities', before);
    expect(await screen.findByText(SCREEN)).toBeInTheDocument();
  });

  it.each(['/models/Order/x/entities', '/models/%zz/1/entities'])('says when the address names no model: %s', (at) => {
    get.mockResolvedValue({ data: [] });
    setup(at);
    expect(screen.getByText('This address names no model.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All models' })).toBeInTheDocument();
  });
});
