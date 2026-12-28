import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../api/axios', () => ({ default: { get } }));

import { queryKeys } from '../../api/queries';
import { Models } from './Models';

const item = (modelName: string, modelVersion: number) => ({ id: `${modelName}${modelVersion}`, modelName, modelVersion, currentState: 'LOCKED' });
const MODELS = [item('Order', 1), item('Invoice', 1), item('Order', 2), item('a b', 1)];
const COUNTS = [{ modelName: 'Order', modelVersion: 2, count: 1204 }, { modelName: 'Order', modelVersion: 1, count: 3 }];

/** Answers per call; a function is asked each time. */
function answer({ models = MODELS, counts = COUNTS }: { models?: unknown; counts?: unknown }) {
  get.mockImplementation(async (url: string) => {
    const of = url === '/model/' ? models : counts;
    const data = typeof of === 'function' ? await of() : of;
    return { data };
  });
}

function setup(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter><Models /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const cells = () =>
  screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));

describe('Models', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('lists each version with its entities, the name once', async () => {
    answer({});
    setup();
    await screen.findByText('1,204');
    expect(cells()).toEqual([
      ['a b', '1', '0', 'SchemaWorkflowsEntities'],
      ['Invoice', '1', '0', 'SchemaWorkflowsEntities'],
      ['Order', '2', '1,204', 'SchemaWorkflowsEntities'],
      ['1', '3', 'SchemaWorkflowsEntities'],
    ]);
    expect(screen.getByRole('heading', { level: 1, name: 'Models' })).toBeInTheDocument();
    expect(document.title).toBe('Models');
    expect(screen.getByRole('link', { name: 'Schema of Order 2' })).toHaveAttribute('href', '/models/Order/2/schema');
    expect(screen.getByRole('link', { name: 'Workflows of Order 2' })).toHaveAttribute('href', '/models/Order/2/workflows');
    expect(screen.getByRole('link', { name: 'Entities of a b 1' })).toHaveAttribute('href', '/models/a%20b/1/entities');
  });

  it('shows the list read before at once, and reads it afresh: a model may be new', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } });
    client.setQueryData(queryKeys.entityModelList(), [item('Order', 1)]);
    answer({});
    setup(client);
    expect(screen.getByText('Order')).toBeInTheDocument();
    expect(await screen.findByText('Invoice')).toBeInTheDocument();
  });

  it('filters by name', async () => {
    answer({});
    setup();
    await screen.findByText('Invoice');
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter models' }), 'ORD');
    expect(screen.queryByText('Invoice')).toBeNull();
    expect(screen.getByText('Order')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter models' }), 'x');
    expect(screen.getByText('No model has that name.')).toBeInTheDocument();
  });

  it('shows no number while the numbers load', async () => {
    answer({ counts: () => new Promise(() => {}) });
    setup();
    await screen.findByText('Invoice');
    expect(cells()[1]).toEqual(['Invoice', '1', '', 'SchemaWorkflowsEntities']);
  });

  it('lists the models without numbers when these fail, says so and tries again', async () => {
    let works = false;
    answer({ counts: () => (works ? COUNTS : Promise.reject(new Error('no'))) });
    setup();
    expect(await screen.findByText('The number of entities could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Entities' })).toBeNull();
    expect(cells()[1]).toEqual(['Invoice', '1', 'SchemaWorkflowsEntities']);
    works = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('1,204')).toBeInTheDocument();
    expect(screen.queryByText('The number of entities could not be loaded.')).toBeNull();
  });

  it('says when the models cannot be loaded, and tries again', async () => {
    let works = false;
    answer({ models: () => (works ? MODELS : Promise.reject(new Error('no'))) });
    setup();
    expect(await screen.findByText('The models could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText('This environment has no models.')).toBeNull();
    works = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Invoice')).toBeInTheDocument();
  });

  it('says when there are none', async () => {
    answer({ models: [] });
    setup();
    await waitFor(() => expect(screen.getByText('This environment has no models.')).toBeInTheDocument());
    expect(screen.queryByRole('table')).toBeNull();
  });
});
