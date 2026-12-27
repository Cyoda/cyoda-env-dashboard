import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { AxiosHeaders, type AxiosAdapter } from 'axios';
import { axios } from '../../../api';
import { writeFindRequest, type FindRequest } from '../../../api/instances';
import { useEntityModelList } from '../../../api/queries';
import { Unstyled } from '../../../components/__tests__/unstyled';
import { Entities } from '../Entities';

// With the real search job and a fake cyoda-go behind axios: what the page does reaches cyoda-go.

vi.mock('../../../api/queries', async () => {
  const actual = await vi.importActual<typeof import('../../../api/queries')>('../../../api/queries');
  return { ...actual, useEntityModelList: vi.fn() };
});

const JOB = '0b5c2e9a-3f1d-11ee-be56-0242ac120002';
const MODELS = { data: [], isLoading: false, isSuccess: true, isError: false };
const REQUEST: FindRequest = {
  modelRef: { entityName: 'shipment', modelVersion: 1 },
  conditions: [{ text: 'state = SENT', condition: { type: 'lifecycle', field: 'state', operatorType: 'EQUALS', value: 'SENT' } }],
  columns: [],
};

let calls: { method: string; url: string }[];
const original = axios.defaults.adapter;
const adapter: AxiosAdapter = async (config) => {
  const method = String(config.method).toUpperCase();
  const url = String(config.url);
  calls.push({ method, url });
  const body = method === 'POST' ? JSON.stringify(JOB) : method === 'PUT' ? '{}' : JSON.stringify({ searchJobStatus: 'RUNNING' });
  return { status: 200, statusText: '', data: body, config, headers: new AxiosHeaders({ 'content-type': 'application/json' }) };
};
const cancels = () => calls.filter((c) => c.method === 'PUT').map((c) => c.url);

let go: NavigateFunction;
function Spy() {
  go = useNavigate();
  return null;
}

const MODEL = { entityName: 'shipment', modelVersion: 1 };

function renderRunning() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <App>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[{ pathname: '/models/shipment/1/entities', search: '', state: writeFindRequest(REQUEST) }]}>
          <Spy />
          <Routes>
            <Route path="/models/:name/:version/entities" element={<Entities modelRef={MODEL} />} />
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </App>,
    { wrapper: Unstyled },
  );
}

describe('Entities with the real search job', () => {
  beforeEach(() => {
    calls = [];
    axios.defaults.adapter = adapter;
    vi.mocked(useEntityModelList).mockReturnValue(MODELS as unknown as ReturnType<typeof useEntityModelList>);
  });

  afterEach(() => {
    axios.defaults.adapter = original;
  });

  // The first status is asked after 0.3 s: then the page knows the job.
  const running = () => waitFor(() => expect(calls.some((c) => c.url.endsWith('/status'))).toBe(true));

  it('leaving the page cancels the search that runs', async () => {
    renderRunning();
    await running();
    expect(cancels()).toEqual([]);
    act(() => go('/elsewhere'));
    await waitFor(() => expect(cancels()).toEqual([`/search/async/${JOB}/cancel`]));
  });

  it('Cancel cancels it', async () => {
    renderRunning();
    await running();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(cancels()).toEqual([`/search/async/${JOB}/cancel`]));
    expect(screen.getByRole('status')).toHaveTextContent('Search cancelled.');
  });
});
