import React, { useMemo } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type Location, type NavigateFunction } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { placeOf } from '../../../addresses';
import type { ModelRef } from '../../../api/workflows';
import { Entities } from '../Entities';
import { draftOf, getInstancesGateway, readFindRequest, writeAskedField, writeFindRequest, type FindRequest } from '../../../api/instances';
import { useSearchJob, useSearchPage, type FoundEntity, type SearchJob } from '../../../api/instances/searchJob';
import { ExactNumber } from '../../../api/exactJson';
import { Unstyled } from '../../../components/__tests__/unstyled';
import { utcText, whenText } from '../../../components/time';

vi.mock('../../../api/instances', async () => {
  const actual = await vi.importActual<any>('../../../api/instances');
  return { ...actual, getInstancesGateway: vi.fn() };
});

vi.mock('../../../api/instances/searchJob', async () => {
  const actual = await vi.importActual<typeof import('../../../api/instances/searchJob')>('../../../api/instances/searchJob');
  return { ...actual, useSearchJob: vi.fn(), useSearchPage: vi.fn() };
});

function Where() {
  const location = useLocation();
  return <p>{`at ${location.pathname}${location.search}`}</p>;
}

/** The page as the routes show it: its model comes from the address. */
function AtModel() {
  const { model } = placeOf(useLocation().pathname);
  const key = JSON.stringify(model);
  return <Entities key={key} modelRef={useMemo(() => JSON.parse(key) as ModelRef, [key])} />;
}

/** Where the router is, and a way to go Back as the browser does. */
let seen: Location;
let go: NavigateFunction;
function Spy() {
  seen = useLocation();
  go = useNavigate();
  return null;
}

type Entry = string | { pathname: string; search: string; state: unknown };

function renderAt(url: Entry, before: Entry[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[...before, url]} initialIndex={before.length}>
          <Spy />
          <Routes>
            <Route path="/models/:name/:version/entities" element={<AtModel />} />
                        <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </App>,
    { wrapper: Unstyled },
  );
}

const mkPage = (items: any[], hasMore = false) => ({ items, hasMore });

// The search job and its pages, as stable objects: a new object each render would render again and again.
const again = vi.fn();
const expire = vi.fn();
const ref = { entityName: 'shipment', modelVersion: 1 };
const job = (patch: Partial<SearchJob>): SearchJob => ({ state: 'idle', seconds: 0, again, expire, ...patch });
const IDLE = job({});
const RUNNING = job({ state: 'running', seconds: 4, jobId: 'j1', ref });
const DONE = job({ state: 'done', seconds: 1, total: 2, jobId: 'j1', ref });
const MANY = job({ state: 'done', seconds: 2, total: 1204, jobId: 'j1', ref });
const EXPIRED = job({ state: 'expired', seconds: 1, jobId: 'j1', ref });
const FAILED = job({ state: 'failed', seconds: 1, detail: 'INVALID_CONDITION: no field $.amount in shipment', jobId: 'j1', ref });
let current: SearchJob = DONE;

const BIG = '12345678901234567890';
const found = (id: string, data: FoundEntity['data']): FoundEntity => ({
  entityId: id, entityName: 'shipment', modelVersion: 1, state: 'SENT', data,
});
const PAGES = new Map<number, unknown>([
  [0, { data: { items: [
    found('e1', { amount: new ExactNumber(BIG), legs: [{ mode: 'SEA' }, { mode: 'AIR' }], note: null }),
    found('e2', { amount: new ExactNumber('532.50'), legs: [{ mode: 'SEA' }, {}] }),
  ], total: 2 }, isLoading: false, isError: false, error: null }],
  [1, { data: { items: [found('e21', { amount: 7 })], total: 1204 }, isLoading: false, isError: false, error: null }],
]);
type SearchPageResult = ReturnType<typeof useSearchPage>;
const NO_PAGE = { data: undefined, isLoading: false, isError: false, error: null };

beforeEach(() => {
  current = DONE;
  vi.mocked(useSearchJob).mockImplementation((_ref, condition) => (condition === undefined ? IDLE : current));
  vi.mocked(useSearchPage).mockImplementation((j, n) => (j.state === 'done' ? PAGES.get(n) ?? NO_PAGE : NO_PAGE) as SearchPageResult);
});

describe('Entities — basic shell', () => {
  beforeEach(() => { vi.mocked(getInstancesGateway).mockReset(); });

  it('has its heading and names the browser tab; the model is chosen elsewhere', () => {
    vi.mocked(getInstancesGateway).mockReturnValue({
      list: vi.fn().mockResolvedValue(mkPage([])),
      search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/models/Customer/1/entities');
    expect(screen.getByRole('heading', { name: 'Entities' })).toBeInTheDocument();
    expect(document.title).toBe('Customer 1 · Entities');
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('fills the window, and the table takes what is left', async () => {
    const list = vi.fn().mockResolvedValue(mkPage([{ entityId: 'e1', entityName: 'Customer', modelVersion: 1, state: 'NEW' }]));
    vi.mocked(getInstancesGateway).mockReturnValue({ list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn() } as unknown as ReturnType<typeof getInstancesGateway>);
    renderAt('/models/Customer/1/entities');
    const table = await screen.findByRole('table');
    expect(screen.getByRole('heading', { name: 'Entities' }).closest('.app-page-fill')).not.toBeNull();
    expect(table.closest('.entities-page__table')).not.toBeNull();
  });

  it('with entityName + modelVersion in URL: calls list and renders one row per item', async () => {
    const list = vi.fn().mockResolvedValue(mkPage([
      { entityId: 'e1', entityName: 'Customer', modelVersion: 1, state: 'NEW' },
      { entityId: 'e2', entityName: 'Customer', modelVersion: 1, state: 'DONE' },
    ]));
    vi.mocked(getInstancesGateway).mockReturnValue({
      list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/models/Customer/1/entities');
    await waitFor(() => expect(screen.getByText('e1')).toBeInTheDocument());
    expect(screen.getByText('e2')).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ entityName: 'Customer', modelVersion: 1 }),
      expect.objectContaining({ pageSize: 20, pageNumber: 0 }),
    );
  });

  it('opens an entity under its model', async () => {
    const list = vi.fn().mockResolvedValue(mkPage([
      { entityId: 'e1', entityName: 'Customer', modelVersion: 1, state: 'NEW' },
    ]));
    vi.mocked(getInstancesGateway).mockReturnValue({
      list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/models/Customer/1/entities');
    const user = userEvent.setup();
    expect(await screen.findByText('e1')).toBeInTheDocument();
    // A click anywhere on the row opens the entity; there is no Open button and no Action column.
    expect(screen.queryByRole('button', { name: 'Open' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).not.toContain('Action');
    await clickRow(user, 'e1');
    expect(await screen.findByText('at /models/Customer/1/entities/e1')).toBeInTheDocument();
    // From the plain list, there is no result to come back to.
    expect(seen.state).toBeNull();
  });

  it('the entity id is a link: Tab and Enter open it, and a click with a modifier is left to the browser', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue(mkPage([{ entityId: 'e/1', entityName: 'Customer', modelVersion: 1, state: 'NEW' }]));
    vi.mocked(getInstancesGateway).mockReturnValue({ list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn() } as unknown as ReturnType<typeof getInstancesGateway>);
    renderAt('/models/Customer/1/entities');
    const link = await screen.findByRole('link', { name: 'e/1' });
    expect(link).toHaveAttribute('href', '/models/Customer/1/entities/e%2F1');
    // A new tab: the browser opens it, and the row does not open the entity here as well.
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) {
      fireEvent.click(link, modifier);
      expect(seen.pathname).toBe('/models/Customer/1/entities');
    }
    // So does a click on the row with a modifier.
    fireEvent.click(within(rowOf('e/1')).getAllByRole('cell')[2], { metaKey: true });
    expect(seen.pathname).toBe('/models/Customer/1/entities');
    act(() => link.focus());
    await user.keyboard('{Enter}');
    expect(await screen.findByText('at /models/Customer/1/entities/e%2F1')).toBeInTheDocument();
  });

  it('selecting text in a row does not open the entity', async () => {
    const list = vi.fn().mockResolvedValue(mkPage([{ entityId: 'e1', entityName: 'Customer', modelVersion: 1, state: 'NEW' }]));
    vi.mocked(getInstancesGateway).mockReturnValue({ list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn() } as unknown as ReturnType<typeof getInstancesGateway>);
    renderAt('/models/Customer/1/entities');
    const state = await screen.findByText('NEW');
    const range = document.createRange();
    range.selectNodeContents(state);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.click(state);
    expect(seen.pathname).toBe('/models/Customer/1/entities');
    window.getSelection()!.removeAllRanges();
  });

  it('shows the times as the entity viewer does, and no workflow column: cyoda-go names none', async () => {
    const created = '2026-12-24T04:43:32.058195845Z';
    const updated = '2026-12-24T05:01:09.5Z';
    const list = vi.fn().mockResolvedValue(mkPage([
      { entityId: 'e1', entityName: 'Customer', modelVersion: 1, state: 'NEW', creationDate: created, lastUpdateTime: updated },
    ]));
    vi.mocked(getInstancesGateway).mockReturnValue({ list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn() } as unknown as ReturnType<typeof getInstancesGateway>);
    renderAt('/models/Customer/1/entities');
    const row = await screen.findByRole('row', { name: /e1/ });
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).not.toContain('Current Workflow');
    expect(headers).toEqual(expect.arrayContaining(['Created', 'Updated']));
    for (const time of [created, updated]) {
      const shown = within(row).getByText(whenText(time));
      expect(shown.tagName).toBe('TIME');
      expect(shown).toHaveAttribute('dateTime', time);
      expect(shown).toHaveAttribute('title', utcText(time));
    }
    expect(within(row).queryByText(created)).not.toBeInTheDocument();
  });

  it('Next page click increments pageNumber', async () => {
    const list = vi.fn().mockResolvedValue(mkPage([{ entityId: 'e1', entityName: 'Customer', modelVersion: 1, state: 'NEW' }], true));
    vi.mocked(getInstancesGateway).mockReturnValue({
      list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/models/Customer/1/entities');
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

describe('Entities — entity-IDs filter', () => {
  beforeEach(() => { vi.mocked(getInstancesGateway).mockReset(); });

  it('typing IDs and clicking Search calls list with entityIds', async () => {
    const list = vi.fn().mockResolvedValue(mkPage([]));
    vi.mocked(getInstancesGateway).mockReturnValue({
      list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/models/Customer/1/entities');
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

  it('with >100 IDs: shows a banner and does NOT call list', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue(mkPage([]));
    vi.mocked(getInstancesGateway).mockReturnValue({
      list, search: vi.fn(), load: vi.fn(), loadChanges: vi.fn(),
    } as any);
    renderAt('/models/Customer/1/entities');
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));   // initial load
    list.mockClear();
    const ids = Array.from({ length: 101 }, (_, i) => `id-${i}`).join(',');
    // A list of ids is pasted, not typed.
    await user.click(screen.getByPlaceholderText(/Search by id/i));
    await user.paste(ids);
    await user.click(screen.getByRole('button', { name: /^Search$/i }));
    expect(await screen.findByText(/Too many IDs/i)).toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });
});

const amount = { type: 'simple', jsonPath: '$.amount', operatorType: 'EQUALS', value: new ExactNumber(BIG) };
const sea = { type: 'simple', jsonPath: '$.legs[*].mode', operatorType: 'EQUALS', value: 'SEA' };
const sent = { type: 'lifecycle', field: 'state', operatorType: 'EQUALS', value: 'SENT' };
const REQUEST: FindRequest = {
  modelRef: ref,
  conditions: [
    { text: `$.amount = ${BIG}`, condition: amount },
    { text: '$.legs[*].mode = "SEA"', condition: sea },
    { text: 'state = SENT', condition: sent },
  ],
  columns: ['$.amount', '$.legs[*].mode', '$.note'],
};
const ADDRESS = '/models/shipment/1/entities';
/** The entry as the browser keeps it: state goes through a structured clone. */
const withFind = (request: FindRequest, more: Record<string, unknown> = {}): Entry => ({
  pathname: ADDRESS, search: '', state: structuredClone({ ...writeFindRequest(request), ...more }),
});
const lastSearch = () => vi.mocked(useSearchJob).mock.calls.at(-1)!;
/** A click on a row, away from its link, as a person clicks it: on its state. */
const rowOf = (id: string) => screen.getByRole('row', { name: new RegExp(id) });
const clickRow = (user: ReturnType<typeof userEvent.setup>, id: string) => user.click(within(rowOf(id)).getAllByRole('cell')[2]);
const chips = () => within(screen.getByRole('list', { name: 'Conditions' })).getAllByRole('listitem').map((li) => li.querySelector('code')?.textContent);

function plainList() {
  const list = vi.fn().mockResolvedValue(mkPage([{ entityId: 'p1', entityName: 'shipment', modelVersion: 1, state: 'NEW' }]));
  const search = vi.fn();
  vi.mocked(getInstancesGateway).mockReturnValue({ list, search, load: vi.fn(), loadChanges: vi.fn() } as unknown as ReturnType<typeof getInstancesGateway>);
  return { list, search };
}

describe('Entities — the results of a search with conditions', () => {
  beforeEach(() => { vi.mocked(getInstancesGateway).mockReset(); });

  it('shows a chip per condition and a column per searched field, numbers digit for digit', async () => {
    const { list } = plainList();
    renderAt(withFind(REQUEST));
    expect(chips()).toEqual([`$.amount = ${BIG}`, '$.legs[*].mode = "SEA"', 'state = SENT']);
    // All conditions must hold; the number goes as a number, every digit.
    const [searchedRef, condition] = lastSearch();
    expect(searchedRef).toEqual(ref);
    expect(JSON.stringify(condition)).toBe(JSON.stringify({ type: 'group', operator: 'AND', conditions: [amount, sea, sent] }));
    expect(JSON.stringify(condition)).toContain(`"value":${BIG}`);
    expect(screen.getByRole('status')).toHaveTextContent('2 found');

    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).toEqual(expect.arrayContaining(['amount', 'legs[*].mode', 'note']));
    const cells = (id: string) => within(screen.getByRole('row', { name: new RegExp(id) })).getAllByRole('cell').map((td) => td.textContent);
    expect(cells('e1')).toEqual(expect.arrayContaining([BIG, '"SEA", "AIR"', 'null']));
    expect(cells('e2')).toEqual(expect.arrayContaining(['532.50', '"SEA", not set', 'not set']));
    // The plain list is not asked for.
    expect(list).not.toHaveBeenCalled();
    await userEvent.click(within(rowOf('e1')).getByRole('link', { name: 'e1' }));
    expect(await screen.findByText('at /models/shipment/1/entities/e1')).toBeInTheDocument();
    // The link takes this entry along, as a click on the row does.
    expect(seen.state).toEqual({ from: { ...writeFindRequest(REQUEST), page: 0, job: 'j1' } });
  });

  it('removing a chip searches again, and reload and Back keep what is left; none of it is in the address', async () => {
    const user = userEvent.setup();
    plainList();
    const view = renderAt(withFind(REQUEST), ['/start']);
    await user.click(screen.getByRole('button', { name: `Remove $.amount = ${BIG}` }));
    expect(chips()).toEqual(['$.legs[*].mode = "SEA"', 'state = SENT']);
    expect(JSON.stringify(lastSearch()[1])).toBe(JSON.stringify({ type: 'group', operator: 'AND', conditions: [sea, sent] }));
    expect(seen.search).toBe('');
    expect(seen.pathname).toBe(ADDRESS);

    // Open a result and come Back: the smaller search is there.
    await clickRow(user, 'e1');
    expect(await screen.findByText('at /models/shipment/1/entities/e1')).toBeInTheDocument();
    act(() => go(-1));
    expect(chips()).toEqual(['$.legs[*].mode = "SEA"', 'state = SENT']);
    // The entry was replaced, not added: Back once more leaves the list.
    const kept = seen.state;
    act(() => go(-1));
    expect(await screen.findByText('at /start')).toBeInTheDocument();

    // A reload reads the entry as the browser kept it.
    view.unmount();
    renderAt({ pathname: ADDRESS, search: '', state: structuredClone(kept) });
    expect(chips()).toEqual(['$.legs[*].mode = "SEA"', 'state = SENT']);
  });

  it('removing the last chip shows the plain list', async () => {
    const user = userEvent.setup();
    const { list } = plainList();
    renderAt(withFind({ ...REQUEST, conditions: [REQUEST.conditions[2]] }));
    await user.click(screen.getByRole('button', { name: 'Remove state = SENT' }));
    expect(await screen.findByText('p1')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Conditions' })).not.toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(ref, { pageSize: 20, pageNumber: 0 });
    expect(lastSearch()[1]).toBeUndefined();
    expect(readFindRequest(seen.state)).toBeUndefined();
    expect(seen.search).toBe('');
  });

  it('runs the advanced search as a job too, and shows more than 1,000 matches page by page', async () => {
    const user = userEvent.setup();
    current = MANY;
    const { search } = plainList();
    renderAt(ADDRESS);
    expect(await screen.findByText('p1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Advanced search' }));
    const drawer = await screen.findByRole('dialog', { name: 'Advanced search' });
    await user.clear(within(drawer).getByRole('textbox'));
    await user.click(within(drawer).getByRole('textbox'));
    await user.paste(`{"type":"simple","jsonPath":"$.amount","operatorType":"GREATER_THAN","value":${BIG}}`);
    await user.click(within(drawer).getByRole('button', { name: 'Search' }));

    expect(chips()).toEqual(['Advanced search']);
    expect(JSON.stringify(lastSearch()[1])).toBe(
      `{"type":"group","operator":"AND","conditions":[{"type":"simple","jsonPath":"$.amount","operatorType":"GREATER_THAN","value":${BIG}}]}`,
    );
    expect(search).not.toHaveBeenCalled();
    expect(seen.search).toBe('');
    expect(screen.getByRole('status')).toHaveTextContent('1,204 found');
    expect(screen.getByText('Page 1 of 61')).toBeInTheDocument();
    expect(useSearchPage).toHaveBeenLastCalledWith(MANY, 0, 20);

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(useSearchPage).toHaveBeenLastCalledWith(MANY, 1, 20);
    expect(screen.getByText('Page 2 of 61')).toBeInTheDocument();
    expect(screen.getByText('e21')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(screen.getByText('Page 1 of 61')).toBeInTheDocument();
  });

  it('an advanced search adds to the chips and takes the place of an earlier one', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(withFind({ ...REQUEST, conditions: [REQUEST.conditions[2], { text: 'Advanced search', condition: sea }] }));
    await user.click(screen.getByRole('button', { name: 'Advanced search' }));
    const drawer = await screen.findByRole('dialog', { name: 'Advanced search' });
    await user.clear(within(drawer).getByRole('textbox'));
    await user.click(within(drawer).getByRole('textbox'));
    await user.paste(JSON.stringify(amount));
    await user.click(within(drawer).getByRole('button', { name: 'Search' }));
    expect(chips()).toEqual(['state = SENT', 'Advanced search']);
    expect(JSON.stringify(lastSearch()[1])).toBe(JSON.stringify({ type: 'group', operator: 'AND', conditions: [sent, amount] }));
  });

  it('Advanced search opens with the typed search shown, every digit', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(withFind({ ...REQUEST, conditions: [REQUEST.conditions[2], { text: 'Advanced search', condition: amount }] }));
    await user.click(screen.getByRole('button', { name: 'Advanced search' }));
    const drawer = await screen.findByRole('dialog', { name: 'Advanced search' });
    const text = (within(drawer).getByRole('textbox') as HTMLTextAreaElement).value;
    expect(text).toBe(JSON.stringify(amount, null, 2));
    expect(text).toContain(`"value": ${BIG}`);
  });

  it('Advanced search opens with the example when the search has no typed part', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(withFind(REQUEST));
    await user.click(screen.getByRole('button', { name: 'Advanced search' }));
    const drawer = await screen.findByRole('dialog', { name: 'Advanced search' });
    expect((within(drawer).getByRole('textbox') as HTMLTextAreaElement).value).toContain('"jsonPath": "$.field"');
  });

  it('while it runs: "Searching… 4 s" and Cancel, which stops it and keeps the chips', async () => {
    const user = userEvent.setup();
    current = RUNNING;
    plainList();
    renderAt(withFind(REQUEST));
    expect(screen.getByRole('status')).toHaveTextContent('Searching… 4 s');
    // The table waits, with no rows and no pages.
    expect(screen.queryByText('e1')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Pages of the result' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    // No search is watched any more: the job hook cancels the one that ran.
    expect(lastSearch()).toEqual([undefined, undefined, undefined, undefined]);
    expect(screen.getByRole('status')).toHaveTextContent('Search cancelled.');
    expect(chips()).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Search again' }));
    expect(JSON.stringify(lastSearch()[1])).toBe(JSON.stringify({ type: 'group', operator: 'AND', conditions: [amount, sea, sent] }));
    expect(screen.getByRole('status')).toHaveTextContent('Searching… 4 s');
  });

  it.each([
    ['expired', EXPIRED, 'This result has expired.'],
    ['failed', FAILED, 'INVALID_CONDITION: no field $.amount in shipment'],
  ])('%s: says so and offers to search again', async (_, state, text) => {
    const user = userEvent.setup();
    current = state;
    plainList();
    renderAt(withFind(REQUEST));
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    again.mockClear();
    await user.click(screen.getByRole('button', { name: 'Search again' }));
    expect(again).toHaveBeenCalledTimes(1);
  });

  it('a page that cannot be read says so', async () => {
    const user = userEvent.setup();
    const refetch = vi.fn(async () => ({ isError: true }));
    const broken = { data: undefined, isLoading: false, isError: true, error: new Error('x'), refetch };
    vi.mocked(useSearchPage).mockReturnValue(broken as unknown as SearchPageResult);
    plainList();
    renderAt(withFind(REQUEST));
    expect(screen.getByText('This page could not be read.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('a search of another model in the state is not shown', () => {
    const { list } = plainList();
    renderAt({ ...(withFind(REQUEST) as object), pathname: '/models/order/1/entities' } as Entry);
    expect(screen.queryByRole('list', { name: 'Conditions' })).not.toBeInTheDocument();
    expect(lastSearch()[1]).toBeUndefined();
    expect(list).toHaveBeenCalled();
  });

  it('a search by id takes the place of the conditions', async () => {
    const user = userEvent.setup();
    const { list } = plainList();
    renderAt(withFind(REQUEST));
    await user.type(screen.getByPlaceholderText(/Search by id/i), 'a, b');
    await user.click(screen.getByRole('button', { name: /^Search$/i }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(ref, { entityIds: ['a', 'b'] }));
    expect(screen.queryByRole('list', { name: 'Conditions' })).not.toBeInTheDocument();
    expect(readFindRequest(seen.state)).toBeUndefined();
  });

  it('a search with no ids leaves the conditions', async () => {
    const user = userEvent.setup();
    const { list } = plainList();
    renderAt(withFind(REQUEST));
    await user.click(screen.getByRole('button', { name: /^Search$/i }));
    expect(chips()).toHaveLength(3);
    expect(readFindRequest(seen.state)?.conditions).toHaveLength(3);
    expect(list).not.toHaveBeenCalled();
  });

  it('the chip of a typed search shows what it searches, digit for digit, on hover and on focus', async () => {
    plainList();
    renderAt(withFind({ ...REQUEST, conditions: [{ text: 'Advanced search', condition: amount }] }));
    const written = JSON.stringify(amount);
    expect(written).toContain(`"value":${BIG}`);
    const remove = screen.getByRole('button', { name: 'Remove Advanced search' });
    // A screen reader reads it with the chip's button.
    expect(remove).toHaveAccessibleDescription(written);
    act(() => remove.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent(written);
  });

  it('a long value is cut short with an ellipsis, and shown whole on hover and on focus', async () => {
    const user = userEvent.setup();
    const long = `$.ref = "https://example.org/${'a'.repeat(300)}"`;
    plainList();
    renderAt(withFind({ ...REQUEST, conditions: [{ text: long, condition: sea }, REQUEST.conditions[2]] }));
    const [chip] = within(screen.getByRole('list', { name: 'Conditions' })).getAllByRole('listitem');
    expect(chip).toHaveStyle({ minWidth: '0', maxWidth: '100%' });
    expect(within(chip).getByText(long)).toHaveStyle({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });

    // By keyboard: the chip's button shows it, and removes the chip.
    const remove = within(chip).getByRole('button', { name: `Remove ${long}` });
    act(() => remove.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent(long);
    await user.keyboard('{Enter}');
    expect(chips()).toEqual(['state = SENT']);
  });

  it('a chip shows its whole text on hover', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(withFind(REQUEST));
    expect(screen.queryByRole('tooltip')).toBeNull();
    await user.hover(screen.getByText('$.legs[*].mode = "SEA"'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('$.legs[*].mode = "SEA"');
  });

  it('Back from an opened result comes to the same page of the same result', async () => {
    const user = userEvent.setup();
    current = MANY;
    plainList();
    renderAt(withFind(REQUEST), ['/start']);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    // The entry keeps the page and the job that found it; the address stays as it was.
    expect(seen.state).toMatchObject({ page: 1, job: 'j1' });
    expect(seen.search).toBe('');
    await clickRow(user, 'e21');
    expect(await screen.findByText('at /models/shipment/1/entities/e21')).toBeInTheDocument();
    // The entity gets this entry's state, for its own Back to entities.
    expect(seen.state).toEqual({ from: { ...writeFindRequest(REQUEST), page: 1, job: 'j1' } });
    expect(readFindRequest(structuredClone(seen.state).from)).toEqual(readFindRequest(writeFindRequest(REQUEST)));
    vi.mocked(useSearchJob).mockClear();
    act(() => go(-1));
    expect(screen.getByText('Page 2 of 61')).toBeInTheDocument();
    // The done job is taken up, not searched anew.
    expect(vi.mocked(useSearchJob).mock.calls[0][2]).toBe('j1');
    expect(useSearchPage).toHaveBeenLastCalledWith(MANY, 1, 20);
  });

  it('a kept page past the last shows the last', () => {
    current = MANY;
    plainList();
    renderAt(withFind(REQUEST, { page: 99, job: 'j1' }));
    expect(screen.getByText('Page 61 of 61')).toBeInTheDocument();
    expect(useSearchPage).toHaveBeenLastCalledWith(MANY, 60, 20);
  });

  it('a page whose result has expired does not say it could not be read', () => {
    const response = {
      status: 404, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
      data: { status: 404, detail: 'search job not found', properties: { errorCode: 'SEARCH_JOB_NOT_FOUND' } },
    };
    const error = new AxiosError('refused', undefined, response.config, undefined, response);
    const gone = { data: undefined, isLoading: false, isError: true, error, refetch: vi.fn() };
    vi.mocked(useSearchPage).mockReturnValue(gone as unknown as SearchPageResult);
    plainList();
    renderAt(withFind(REQUEST));
    expect(screen.queryByText('This page could not be read.')).not.toBeInTheDocument();
  });
});

describe('Entities — the pages of a result', () => {
  beforeEach(() => {
    vi.mocked(getInstancesGateway).mockReset();
    current = MANY;
    plainList();
  });
  const pageBox = () => screen.getByRole('textbox', { name: 'Go to page' });
  const button = (name: string) => screen.getByRole('button', { name });

  it('First and Last go to the ends; each is off there, and keeps the focus', async () => {
    const user = userEvent.setup();
    renderAt(withFind(REQUEST));
    expect(screen.getByRole('navigation', { name: 'Pages of the result' })).toBeInTheDocument();
    expect(button('First')).toHaveAttribute('aria-disabled', 'true');
    expect(button('Previous')).toHaveAttribute('aria-disabled', 'true');

    await user.click(button('Last'));
    expect(screen.getByText('Page 61 of 61')).toBeInTheDocument();
    expect(useSearchPage).toHaveBeenLastCalledWith(MANY, 60, 20);
    expect(seen.state).toMatchObject({ page: 60, job: 'j1' });
    expect(seen.search).toBe('');
    // Off now, and still focused: a button that is off keeps the focus.
    expect(button('Last')).toHaveAttribute('aria-disabled', 'true');
    expect(button('Next')).toHaveAttribute('aria-disabled', 'true');
    expect(document.activeElement).toBe(button('Last'));
    // Pressed while off, it does nothing.
    await user.click(button('Last'));
    await user.click(button('Next'));
    expect(seen.state).toMatchObject({ page: 60 });

    await user.click(button('First'));
    expect(screen.getByText('Page 1 of 61')).toBeInTheDocument();
    expect(seen.state).toMatchObject({ page: 0, job: 'j1' });
    expect(document.activeElement).toBe(button('First'));
    expect(button('Last')).not.toHaveAttribute('aria-disabled');
  });

  it('a page number and Enter go to that page; the focus stays in the box', async () => {
    const user = userEvent.setup();
    renderAt(withFind(REQUEST), ['/start']);
    await user.click(pageBox());
    await user.keyboard('42{Enter}');
    expect(screen.getByText('Page 42 of 61')).toBeInTheDocument();
    expect(useSearchPage).toHaveBeenLastCalledWith(MANY, 41, 20);
    expect(seen.state).toMatchObject({ page: 41, job: 'j1' });
    expect(document.activeElement).toBe(pageBox());
    expect(pageBox()).toHaveValue('');

    // Open a result and come Back: the same page.
    await user.keyboard('2{Enter}');
    expect(screen.getByText('Page 2 of 61')).toBeInTheDocument();
    await clickRow(user, 'e21');
    expect(await screen.findByText('at /models/shipment/1/entities/e21')).toBeInTheDocument();
    act(() => go(-1));
    expect(screen.getByText('Page 2 of 61')).toBeInTheDocument();
  });

  it('a result of one page: all four are off, and only 1 is a page', async () => {
    const user = userEvent.setup();
    current = DONE;
    renderAt(withFind(REQUEST));
    expect(screen.getByText('Page 1 of 1')).toBeInTheDocument();
    for (const name of ['First', 'Previous', 'Next', 'Last']) expect(button(name)).toHaveAttribute('aria-disabled', 'true');
    await user.click(pageBox());
    await user.keyboard('2{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a page from 1 to 1.');
    await user.keyboard('{Backspace}1{Enter}');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Page 1 of 1')).toBeInTheDocument();
    expect(useSearchPage).toHaveBeenLastCalledWith(DONE, 0, 20);
  });

  it('a stored page past the end shows the last, with Next and Last off and Previous going to the one before', async () => {
    const user = userEvent.setup();
    renderAt(withFind(REQUEST, { page: 99, job: 'j1' }));
    expect(screen.getByText('Page 61 of 61')).toBeInTheDocument();
    expect(button('Next')).toHaveAttribute('aria-disabled', 'true');
    expect(button('Last')).toHaveAttribute('aria-disabled', 'true');
    await user.click(button('Previous'));
    expect(screen.getByText('Page 60 of 61')).toBeInTheDocument();
    expect(seen.state).toMatchObject({ page: 59 });
  });

  it('moving with a button takes a wrong page number and its message away', async () => {
    const user = userEvent.setup();
    renderAt(withFind(REQUEST));
    await user.click(pageBox());
    await user.keyboard('99{Enter}');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await user.click(button('Last'));
    expect(screen.getByText('Page 61 of 61')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(pageBox()).not.toHaveAttribute('aria-invalid');
    expect(pageBox()).toHaveValue('');
  });

  it.each([['0'], ['62'], ['abc'], ['2.5'], ['']])('"%s" says which pages there are and goes nowhere', async (typed) => {
    const user = userEvent.setup();
    renderAt(withFind(REQUEST));
    await user.click(button('Next'));
    await user.click(pageBox());
    await user.keyboard(`${typed}{Enter}`);
    expect(screen.getByText('Page 2 of 61')).toBeInTheDocument();
    expect(seen.state).toMatchObject({ page: 1 });
    const problem = screen.getByRole('alert');
    expect(problem).toHaveTextContent('Enter a page from 1 to 61.');
    expect(pageBox()).toHaveAttribute('aria-invalid', 'true');
    expect(pageBox()).toHaveAccessibleDescription('Enter a page from 1 to 61.');
    expect(document.activeElement).toBe(pageBox());
    // Typing again takes the message away.
    await user.keyboard('{Backspace}3');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(pageBox()).not.toHaveAttribute('aria-invalid');
  });
});

describe('Entities — the focus stays', () => {
  beforeEach(() => { vi.mocked(getInstancesGateway).mockReset(); });

  it.each([
    ['the next chip', 1, 'Remove state = SENT'],
    ['the chip before, after the last one', 2, '$.legs[*].mode = "SEA"'],
  ])('a removed chip hands it to %s', async (_, index, next) => {
    const user = userEvent.setup();
    plainList();
    renderAt(withFind(REQUEST));
    await user.click(screen.getByRole('button', { name: `Remove ${REQUEST.conditions[index].text}` }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: next.startsWith('Remove') ? next : `Remove ${next}` }));
  });

  it('after the only chip, it goes to the id search', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(withFind({ ...REQUEST, conditions: [REQUEST.conditions[2]] }));
    await user.click(screen.getByRole('button', { name: 'Remove state = SENT' }));
    expect(document.activeElement).toBe(screen.getByPlaceholderText(/Search by id/i));
  });

  it('Cancel and Search again hand it to the status line', async () => {
    const user = userEvent.setup();
    current = RUNNING;
    plainList();
    renderAt(withFind(REQUEST));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(screen.getByRole('status'));
    await user.click(screen.getByRole('button', { name: 'Search again' }));
    expect(document.activeElement).toBe(screen.getByRole('status'));
  });

  it('Search again after an expired result hands it to the status line', async () => {
    const user = userEvent.setup();
    current = EXPIRED;
    plainList();
    renderAt(withFind(REQUEST));
    await user.click(screen.getByRole('button', { name: 'Search again' }));
    expect(document.activeElement).toBe(screen.getByRole('status'));
  });

  it.each([
    ['to the status line once the page is read', false],
    ['to nobody else when the page still cannot be read', true],
  ])('Try again hands it %s', async (_, failsAgain) => {
    const user = userEvent.setup();
    const refetch = vi.fn(async () => ({ isError: failsAgain }));
    const broken = { data: undefined, isLoading: false, isError: true, error: new Error('x'), refetch };
    vi.mocked(useSearchPage).mockReturnValue(broken as unknown as SearchPageResult);
    plainList();
    renderAt(withFind(REQUEST));
    const tryAgain = screen.getByRole('button', { name: 'Try again' });
    await user.click(tryAgain);
    expect(refetch).toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(failsAgain ? tryAgain : screen.getByRole('status')));
  });

  it.each([
    ['Cancel', (drawer: HTMLElement) => within(drawer).getByRole('button', { name: 'Cancel' })],
    ['Close', (drawer: HTMLElement) => within(drawer).getByRole('button', { name: 'Close' })],
  ])('the Advanced search drawer gives it back to its button when it closes with %s', async (_, closer) => {
    const user = userEvent.setup();
    plainList();
    renderAt(ADDRESS);
    const button = screen.getByRole('button', { name: 'Advanced search' });
    await user.click(button);
    const drawer = await screen.findByRole('dialog', { name: 'Advanced search' });
    await user.click(closer(drawer));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Advanced search' })).not.toBeInTheDocument());
    expect(document.activeElement).toBe(button);
  });

  it('the Advanced search drawer gives it back to its button after Escape and after Search', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(ADDRESS);
    const button = screen.getByRole('button', { name: 'Advanced search' });
    await user.click(button);
    const box = within(await screen.findByRole('dialog', { name: 'Advanced search' })).getByRole('textbox');
    await user.click(box);
    // The drawer reads Escape by its keyCode, which user-event does not set.
    fireEvent.keyDown(box, { key: 'Escape', keyCode: 27 });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Advanced search' })).not.toBeInTheDocument());
    expect(document.activeElement).toBe(button);

    await user.click(button);
    const drawer = await screen.findByRole('dialog', { name: 'Advanced search' });
    await user.clear(within(drawer).getByRole('textbox'));
    await user.click(within(drawer).getByRole('textbox'));
    await user.paste(JSON.stringify(sea));
    await user.click(within(drawer).getByRole('button', { name: 'Search' }));
    expect(chips()).toEqual(['Advanced search']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Advanced search' }));
  });
});

describe('Entities — sorting, as cyoda-go sorts', () => {
  beforeEach(() => { vi.mocked(getInstancesGateway).mockReset(); });
  const header = (name: string) => screen.getByRole('columnheader', { name });
  const sorts = () => lastSearch()[3];
  const EVERY = '{"type":"group","operator":"AND","conditions":[]}';

  it('offers the meta fields and the fields without a list, nothing else', () => {
    plainList();
    renderAt(withFind(REQUEST));
    for (const name of ['Entity Id', 'State', 'Created', 'Updated', 'amount', 'note']) {
      expect(header(name), name).toHaveClass('ant-table-column-has-sorters');
      expect(header(name), name).toHaveAttribute('tabindex', '0');
    }
    for (const name of ['Entity', 'legs[*].mode']) expect(header(name), name).not.toHaveClass('ant-table-column-has-sorters');
  });

  it('a click searches again from the first page, ascending, then descending, then not sorted', async () => {
    const user = userEvent.setup();
    current = MANY;
    plainList();
    renderAt(withFind(REQUEST, { page: 3, job: 'j1' }));
    expect(sorts()).toEqual([]);
    vi.mocked(useSearchJob).mockClear();
    await user.click(header('Created'));
    expect(sorts()).toEqual(['@creationDate:asc']);
    // The same search, sorted: it is a new job, not the one kept.
    const [first] = vi.mocked(useSearchJob).mock.calls;
    expect(JSON.stringify(first[1])).toBe(JSON.stringify({ type: 'group', operator: 'AND', conditions: [amount, sea, sent] }));
    expect(first.slice(2)).toEqual([undefined, ['@creationDate:asc']]);
    expect(seen.state).toMatchObject({ page: 0, sort: '@creationDate:asc' });
    expect(header('Created')).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getByText('Page 1 of 61')).toBeInTheDocument();
    expect(seen.search).toBe('');

    await user.click(header('Created'));
    expect(sorts()).toEqual(['@creationDate:desc']);
    expect(header('Created')).toHaveAttribute('aria-sort', 'descending');
    await user.click(header('Created'));
    expect(sorts()).toEqual([]);
    expect(header('Created')).not.toHaveAttribute('aria-sort');
    expect((seen.state as Record<string, unknown>).sort).toBeUndefined();
    expect(chips()).toHaveLength(3);
  });

  it('sorts by a field as its path, and by the id and the state as cyoda-go names them', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(withFind(REQUEST));
    await user.click(header('amount'));
    expect(sorts()).toEqual(['$.amount:asc']);
    await user.click(header('Entity Id'));
    expect(sorts()).toEqual(['@id:asc']);
    await user.click(header('State'));
    expect(sorts()).toEqual(['@state:asc']);
    await user.click(header('Updated'));
    expect(sorts()).toEqual(['@lastUpdateTime:asc']);
    // One sort at a time: the others are not sorted.
    expect(header('State')).not.toHaveAttribute('aria-sort');
  });

  it('the plain list, sorted, is a search of every entity with no chip; not sorted, it is the plain list again', async () => {
    const user = userEvent.setup();
    current = MANY;
    const { list } = plainList();
    renderAt(`${ADDRESS}?page=3`);
    expect(await screen.findByText('p1')).toBeInTheDocument();
    list.mockClear();
    await user.click(header('Created'));
    await user.click(header('Created'));
    expect(lastSearch()[0]).toEqual(ref);
    expect(JSON.stringify(lastSearch()[1])).toBe(EVERY);
    expect(sorts()).toEqual(['@creationDate:desc']);
    expect(screen.queryByRole('list', { name: 'Conditions' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1,204 found');
    expect(screen.getByText('Page 1 of 61')).toBeInTheDocument();
    // The pages of a search are in the entry, not in the address.
    expect(seen.search).toBe('');
    expect(seen.state).toMatchObject({ page: 0, sort: '@creationDate:desc' });
    expect(list).not.toHaveBeenCalled();

    await user.click(header('Created'));
    expect(lastSearch()[1]).toBeUndefined();
    expect(await screen.findByText('p1')).toBeInTheDocument();
    expect(seen.state).toBeNull();
    expect(list).toHaveBeenCalledWith(ref, { pageSize: 20, pageNumber: 0 });
  });

  it('Back and reload keep the sort, and take up the job that found it', async () => {
    const user = userEvent.setup();
    current = MANY;
    plainList();
    const view = renderAt(withFind(REQUEST), ['/start']);
    await user.click(header('Created'));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(seen.state).toMatchObject({ page: 1, job: 'j1', sort: '@creationDate:asc' });
    await clickRow(user, 'e21');
    expect(await screen.findByText('at /models/shipment/1/entities/e21')).toBeInTheDocument();
    expect(seen.state).toEqual({ from: { ...writeFindRequest(REQUEST), page: 1, job: 'j1', sort: '@creationDate:asc' } });
    vi.mocked(useSearchJob).mockClear();
    act(() => go(-1));
    expect(vi.mocked(useSearchJob).mock.calls[0].slice(2)).toEqual(['j1', ['@creationDate:asc']]);
    expect(header('Created')).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getByText('Page 2 of 61')).toBeInTheDocument();

    const kept = seen.state;
    view.unmount();
    vi.mocked(useSearchJob).mockClear();
    renderAt({ pathname: ADDRESS, search: '', state: structuredClone(kept) });
    expect(vi.mocked(useSearchJob).mock.calls[0].slice(2)).toEqual(['j1', ['@creationDate:asc']]);
    expect(screen.getByText('Page 2 of 61')).toBeInTheDocument();
  });

  it('the sorted plain list comes back from the entity, too', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(ADDRESS, ['/start']);
    await user.click(await screen.findByRole('columnheader', { name: 'State' }));
    await clickRow(user, 'e1');
    const from = (seen.state as { from: unknown }).from;
    expect(from).toMatchObject({ sort: '@state:asc', page: 0 });
    // The entity page hands it back with Back to entities.
    act(() => go(ADDRESS, { state: structuredClone(from) }));
    expect(JSON.stringify(lastSearch()[1])).toBe(EVERY);
    expect(sorts()).toEqual(['@state:asc']);
    expect(header('State')).toHaveAttribute('aria-sort', 'ascending');
  });

  it('a sort kept with a search of another model, or one cyoda-go would refuse, is not used', () => {
    plainList();
    renderAt(withFind(REQUEST, { sort: '$.legs[*].mode:asc' }));
    expect(sorts()).toEqual([]);
  });

  it('removing the chips keeps the sort; a new advanced search keeps it too', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(withFind({ ...REQUEST, conditions: [REQUEST.conditions[2]] }, { sort: '@state:desc' }));
    expect(sorts()).toEqual(['@state:desc']);
    await user.click(screen.getByRole('button', { name: 'Remove state = SENT' }));
    expect(JSON.stringify(lastSearch()[1])).toBe(EVERY);
    expect(sorts()).toEqual(['@state:desc']);
    expect(document.activeElement).toBe(screen.getByPlaceholderText(/Search by id/i));

    await user.click(screen.getByRole('button', { name: 'Advanced search' }));
    const drawer = await screen.findByRole('dialog', { name: 'Advanced search' });
    await user.clear(within(drawer).getByRole('textbox'));
    await user.click(within(drawer).getByRole('textbox'));
    await user.paste(JSON.stringify(sea));
    await user.click(within(drawer).getByRole('button', { name: 'Search' }));
    expect(chips()).toEqual(['Advanced search']);
    expect(sorts()).toEqual(['@state:desc']);
  });

  it('the header keeps the focus while the sorted search runs, by mouse and by keyboard', async () => {
    const user = userEvent.setup();
    current = RUNNING;
    plainList();
    renderAt(ADDRESS);
    const created = await screen.findByRole('columnheader', { name: 'Created' });
    await user.click(created);
    expect(screen.getByRole('status')).toHaveTextContent('Searching… 4 s');
    expect(document.activeElement).toBe(header('Created'));
    // antd reads Enter by its keyCode, which user-event does not set.
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', keyCode: 13 });
    expect(sorts()).toEqual(['@creationDate:desc']);
    expect(document.activeElement).toBe(header('Created'));
  });

  it('Space sorts as Enter does, and does not scroll the page', async () => {
    current = RUNNING;
    plainList();
    renderAt(ADDRESS);
    const created = await screen.findByRole('columnheader', { name: 'Created' });
    created.focus();
    expect(fireEvent.keyDown(created, { key: ' ', code: 'Space', keyCode: 32 })).toBe(false);
    expect(sorts()).toEqual(['@creationDate:asc']);
    expect(document.activeElement).toBe(header('Created'));
    fireEvent.keyDown(document.activeElement!, { key: ' ', code: 'Space', keyCode: 32 });
    expect(sorts()).toEqual(['@creationDate:desc']);
  });

  it('a search by id offers no sort', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(withFind(REQUEST, { sort: '@state:asc' }));
    await user.type(screen.getByPlaceholderText(/Search by id/i), 'a');
    await user.click(screen.getByRole('button', { name: /^Search$/i }));
    expect(lastSearch()[1]).toBeUndefined();
    expect(header('State')).not.toHaveClass('ant-table-column-has-sorters');
  });
});

describe('Entities — opened to search by a field', () => {
  beforeEach(() => { vi.mocked(getInstancesGateway).mockReset(); });

  const asked = { path: '$.legs[*].mode', types: ['STRING'] };
  const withAsk = (state: unknown = writeAskedField(asked)): Entry => ({ pathname: ADDRESS, search: '', state: structuredClone(state) });
  const drawer = () => screen.findByRole('dialog', { name: 'Advanced search' });
  const box = async () => within(await drawer()).getByRole('textbox');

  it('opens Advanced for it over the plain list, and searches nothing yet', async () => {
    const { list } = plainList();
    renderAt(withAsk(), ['/before']);
    expect(await box()).toHaveValue(draftOf(asked).text);
    const text = await box();
    await waitFor(() => expect(text).toHaveFocus());
    expect(list).toHaveBeenCalledTimes(1);
    expect(lastSearch()[1]).toBeUndefined();
    // Taken out of the entry, in its place: a reload or Forward opens it no more.
    expect(seen).toMatchObject({ pathname: ADDRESS, state: null });
    act(() => go(-1));
    expect(await screen.findByText('at /before')).toBeInTheDocument();
    act(() => go(1));
    expect(await screen.findByRole('link', { name: 'p1' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Search runs it, as one typed in Advanced', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(withAsk());
    const text = await box();
    await waitFor(() => expect(text).toHaveFocus());
    await user.keyboard('SEA');
    await user.click(within(await drawer()).getByRole('button', { name: 'Search' }));
    expect(chips()).toEqual(['Advanced search']);
    expect(JSON.stringify(lastSearch()[1])).toContain(JSON.stringify(sea));
    await user.click(screen.getByRole('button', { name: 'Advanced search' }));
    expect(((await box()) as HTMLTextAreaElement).value).toContain('"value": "SEA"');
  });

  it('Cancel leaves the plain list, and Advanced then opens with the example', async () => {
    const user = userEvent.setup();
    plainList();
    renderAt(withAsk());
    await user.click(within(await drawer()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const button = screen.getByRole('button', { name: 'Advanced search' });
    expect(button).toHaveFocus();
    await user.click(button);
    expect(((await box()) as HTMLTextAreaElement).value).toContain('"jsonPath": "$.field"');
  });

  it('takes no notice of what is no field', async () => {
    plainList();
    renderAt(withAsk({ ask: { path: 1 } }));
    expect(await screen.findByRole('link', { name: 'p1' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
