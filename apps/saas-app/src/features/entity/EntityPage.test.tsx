import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type Location } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { parseExact } from '../../api/exactJson';
import type { EntityChange } from '../../api/instances';
import type { ModelRef } from '../../api/workflows/workflowDocTypes';
import { fakeCodeLayout } from '../../components/__tests__/codeLayout';
import { formatJson, type Json } from './lib/json';
import { fakeLayout } from './tree/testLayout';

const gateway = { load: vi.fn(), loadChanges: vi.fn(), loadAuditEvents: vi.fn() };
vi.mock('../../api/instances', () => ({ getInstancesGateway: () => gateway }));
const models = { loadSimpleView: vi.fn() };
vi.mock('../../api/models', () => ({ loadSimpleView: (...a: unknown[]) => models.loadSimpleView(...a) }));

import { EntityPage } from './EntityPage';

fakeLayout();
fakeCodeLayout();

const SECRET = 'private-note-value';
const LATEST = `{"amount":12345678901234567890,"customer":{"city":"Leeds","name":"Ada"},"legs":[{"from":"LHR","m":"x","to":"JFK"},{"from":"JFK","to":"SFO"}],"note":"via JFK","secret":"${SECRET}"}`;
const OLDER = '{"amount":1,"note":"old"}';
const MODEL = {
  model: {
    $: { '.amount': 'BIG_INTEGER', '#.customer': 'OBJECT', '#.legs': 'OBJECT', '.note': 'STRING', '.secret': 'STRING' },
    '$.customer': { '.city': 'STRING', '.name': 'STRING' },
    '$.legs[*]': { '#': 'ARRAY_ELEMENT', '.code': 'STRING', '.from': 'STRING', '.m': 'STRING', '.to': 'STRING' },
  },
};
const REF: ModelRef = { entityName: 'shipment', modelVersion: 1 };
const BASE = '/instances/e1?entityName=shipment&modelVersion=1&workflowName=wf';

const T1 = '2026-12-01T10:00:00Z';
const T2 = '2026-12-02T11:30:00Z';
const change = (tx: string, changeType: EntityChange['changeType'], timestamp: string, user = 'ada'): EntityChange => ({
  transactionId: tx, timestamp, user, changeType,
});
const envelope = (tx: string, text: string, state = 'SENT') => ({
  data: parseExact(text),
  meta: { id: 'e1', transactionId: tx, state, modelKey: { name: 'shipment', version: 1 } },
});
const notFound = { response: { status: 404 } };

let client: QueryClient;
const seen: { location?: Location; back?: () => void } = {};
function Spy() {
  seen.location = useLocation();
  const navigate = useNavigate();
  seen.back = () => navigate(-1);
  return null;
}
const field = () => new URLSearchParams(seen.location!.search).get('field');
const href = () => `${seen.location!.pathname}${seen.location!.search}${seen.location!.hash}`;

function renderPage(url = BASE, props: { modelRef?: ModelRef; embedded?: boolean } = { modelRef: REF }) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route
              path="/instances/:instanceId"
              element={
                <>
                  <EntityPage entityId="e1" modelRef={props.modelRef} embedded={props.embedded ?? true} />
                  <Spy />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </App>,
  );
}

const items = () => screen.queryAllByRole('treeitem');
const item = (id: string) => items().find((el) => el.dataset.id === id);
const ids = () => items().map((el) => el.dataset.id);
const search = () => screen.getByRole('searchbox', { name: 'Search names, values and paths' });
const loaded = () => screen.findByRole('treeitem', { name: /amount/ });

beforeEach(() => {
  vi.clearAllMocks();
  gateway.loadAuditEvents.mockResolvedValue({ items: [], hasNext: false });
  gateway.loadChanges.mockResolvedValue([change('b', 'UPDATE', T2), change('a', 'CREATE', T1)]);
  gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
    if (o?.transactionId === 'a') return envelope('a', OLDER, 'NEW');
    if (o?.transactionId === undefined || o.transactionId === 'b') return envelope('b', LATEST);
    throw notFound;
  });
  models.loadSimpleView.mockResolvedValue(MODEL);
});

describe('EntityPage', () => {
  it('shows the frame at once, the entity when it is there', async () => {
    gateway.load.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(search()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy JSON' })).toBeInTheDocument();
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByRole('tree')).toBeNull();
  });

  it('shows the fields with every digit and their types', async () => {
    renderPage();
    await loaded();
    expect(within(item('$.amount')!).getByTestId('value').textContent).toBe('12345678901234567890');
    await waitFor(() => expect(within(item('$.amount')!).getByTestId('types').textContent).toBe('BIG_INTEGER'));
  });

  it('takes the model from meta.modelKey when the link has no entityName', async () => {
    renderPage('/instances/e1', { modelRef: undefined });
    await loaded();
    await waitFor(() => expect(within(item('$.note')!).getByTestId('types').textContent).toBe('STRING'));
    expect(models.loadSimpleView).toHaveBeenCalledWith({ entityName: 'shipment', modelVersion: 1 });
  });

  it('shows the latest version when the version in the link is unknown', async () => {
    renderPage(`${BASE}&v=zzz`);
    expect(await screen.findByText('The version in this link was not found. This is the latest one.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('The version in this link was not found.');
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"via JFK"'));
  });

  it('shows the entity and says so when the field in the link does not exist', async () => {
    renderPage(`${BASE}&field=${encodeURIComponent('$.gone')}`);
    await loaded();
    expect(await screen.findByText('The field $.gone does not exist in this version.')).toBeInTheDocument();
  });

  it('selects and shows the field in the link', async () => {
    renderPage(`${BASE}&field=${encodeURIComponent('$.customer.name')}`);
    await waitFor(() => expect(item('$.customer.name')).toHaveAttribute('aria-selected', 'true'));
    expect(screen.queryByText(/does not exist/)).toBeNull();
  });

  it('says which earlier version it shows; Back after choosing another shows it again', async () => {
    const user = userEvent.setup();
    renderPage(`${BASE}&v=a`);
    const notice = await screen.findByText(/^This is version 1 of 2, from 1 Dec \d\d:\d\d\.$/);
    expect(notice).toBeInTheDocument();
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"old"'));

    await user.click(screen.getByRole('button', { name: 'Back to the latest' }));
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"via JFK"'));
    expect(screen.queryByText(/This is version 1 of 2/)).toBeNull();
    expect(new URLSearchParams(seen.location!.search).get('v')).toBeNull();
    // The button went away: the focus is on the data, not lost.
    expect(screen.getByRole('tree')).toHaveFocus();

    seen.back!();
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"old"'));
    const params = new URLSearchParams(seen.location!.search);
    expect(params.get('v')).toBe('a');
    expect(params.get('entityName')).toBe('shipment');
    expect(params.get('modelVersion')).toBe('1');
    expect(params.get('workflowName')).toBe('wf');
  });

  it('says when a deleted entity was deleted and by whom', async () => {
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === undefined) throw notFound;
      return envelope(o.transactionId, LATEST);
    });
    gateway.loadChanges.mockResolvedValue([
      change('', 'DELETE', '2026-12-03T09:15:00Z', 'bob'), change('b', 'UPDATE', T2), change('a', 'CREATE', T1),
    ]);
    renderPage();
    expect(await screen.findByText(/This entity was deleted on .* by bob\./)).toBeInTheDocument();
    await loaded();
  });

  it('keeps entity values out of the address when searching and selecting', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.type(search(), SECRET);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(item('$.secret')).toHaveAttribute('aria-selected', 'true'));
    await user.click(within(item('$.note')!).getByTestId('value'));
    await user.click(within(item('$.secret')!).getByTestId('value'));
    expect(new URLSearchParams(seen.location!.search).get('field')).toBe('$.secret');
    expect(href()).not.toContain(SECRET);
    expect(decodeURIComponent(href())).not.toContain(SECRET);
    expect(decodeURIComponent(href())).not.toContain('via JFK');
  });

  it('pushes a field chosen by pointer; Back returns to the one before', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(within(item('$.amount')!).getByTestId('value'));
    await user.click(within(item('$.note')!).getByTestId('value'));
    expect(field()).toBe('$.note');
    seen.back!();
    await waitFor(() => expect(field()).toBe('$.amount'));
    expect(item('$.amount')).toHaveAttribute('aria-selected', 'true');
  });

  it('replaces the field when the keyboard moves the active row: Back skips the moves', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(within(item('$.amount')!).getByTestId('value'));
    expect(screen.getByRole('tree')).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(field()).toBe('$.note');
    // One step back is the entry before the click, not $.legs, the row before the last move.
    seen.back!();
    await waitFor(() => expect(field()).toBeNull());
  });

  it('searching leaves the address alone; stepping through matches replaces the field', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    const before = seen.location!.key;
    await user.type(search(), 'jfk');
    await user.click(screen.getByRole('button', { name: 'Expand all' }));
    await user.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(seen.location!.key).toBe(before);
    await user.click(search());
    await user.keyboard('{Enter}{Enter}');
    expect(field()).toBe('$.legs[1].from');
    await user.click(within(item('$.amount')!).getByTestId('value'));
    expect(field()).toBe('$.amount');
    seen.back!();
    await waitFor(() => expect(field()).toBe('$.legs[1].from'));
    // The steps replaced the first entry: there is nothing further back.
    seen.back!();
    await new Promise((r) => setTimeout(r, 20));
    expect(field()).toBe('$.legs[1].from');
  });
});

describe('EntityPage search', () => {
  it('steps with Enter and Shift+Enter, wrapping, and says where it is', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.type(search(), 'jfk');
    expect(await screen.findByText('3 matches')).toBeInTheDocument();
    // The search opened what it needs.
    expect(item('$.legs[0].to')).toBeDefined();
    expect(item('$.legs[1].from')).toBeDefined();
    await user.keyboard('{Enter}');
    expect(screen.getByText('1 of 3')).toHaveAttribute('aria-live', 'polite');
    expect(item('$.legs[0].to')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    expect(item('$.legs[1].from')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}{Enter}');
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    expect(item('$.note')).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('button', { name: 'Previous match' }));
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next match' }));
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    expect(search()).toHaveValue('jfk');
  });

  it('marks the matching text in the tree', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.type(search(), 'jfk');
    await waitFor(() => expect(item('$.legs[0].to')!.querySelector('mark')?.textContent).toBe('JFK'));
  });

  it('lets Collapse all win over the search afterwards', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.type(search(), 'jfk');
    await waitFor(() => expect(item('$.legs[0].to')).toBeDefined());
    await user.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(ids()).toEqual(['$.amount', '$.customer', '$.legs', '$.note', '$.secret']);
    // Toggling and stepping back to the box changes nothing: only a new query opens again.
    await user.click(screen.getByRole('button', { name: 'Show unset fields' }));
    await user.click(screen.getByRole('button', { name: 'Show unset fields' }));
    expect(item('$.legs[0]')).toBeUndefined();
    await user.type(search(), 'x');
    await user.clear(search());
    await user.type(search(), 'lhr');
    await waitFor(() => expect(item('$.legs[0].from')).toBeDefined());
  });

  it('focuses the search with /, unless the focus is in a text field', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard('/');
    expect(search()).toHaveFocus();
    expect(search()).toHaveValue('');
    await user.keyboard('/');
    expect(search()).toHaveValue('/');
  });

  it('clears the search with Escape', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.type(search(), 'jfk');
    expect(await screen.findByText('3 matches')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(search()).toHaveValue('');
    expect(screen.queryByText('3 matches')).toBeNull();
    expect(search()).toHaveFocus();
  });

  it('offers the matches in unset fields and shows them', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await waitFor(() => expect(within(item('$.note')!).getByTestId('types').textContent).toBe('STRING'));
    await user.type(search(), 'code');
    const more = await screen.findByRole('button', { name: '2 more in unset fields' });
    await user.click(more);
    expect(screen.getByRole('button', { name: 'Show unset fields' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(within(item('$.legs[0].code')!).getByTestId('value').textContent).toBe('not set'));
    expect(item('$.legs[1].code')).toBeDefined();
    expect(screen.getByText('2 matches')).toBeInTheDocument();
    expect(search()).toHaveFocus();
  });

  it('keeps only the matching rows and their parents', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.type(search(), 'jfk');
    await user.click(await screen.findByRole('button', { name: 'Only matches' }));
    expect(screen.getByRole('button', { name: 'Only matches' })).toHaveAttribute('aria-pressed', 'true');
    expect(ids()).toEqual(['$.legs', '$.legs[0]', '$.legs[0].to', '$.legs[1]', '$.legs[1].from', '$.note']);
  });
});

describe('EntityPage tools', () => {
  it('copies the JSON with every digit', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(screen.getByRole('button', { name: 'Copy JSON' }));
    expect(await navigator.clipboard.readText()).toBe(formatJson(parseExact(LATEST) as Json));
    expect(await navigator.clipboard.readText()).toContain('12345678901234567890');
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('copies a value and a path from a row', async () => {
    // Puts a clipboard in place that can be read back.
    userEvent.setup();
    renderPage();
    await loaded();
    fireEvent.click(within(item('$.note')!).getByRole('button', { name: 'Copy', hidden: true }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('via JFK'));
    fireEvent.click(within(item('$.note')!).getByRole('button', { name: 'Path', hidden: true }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('$.note'));
  });

  it('says when it could not copy', async () => {
    renderPage();
    await loaded();
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }));
    expect(await screen.findByText('Could not copy')).toBeInTheDocument();
  });

  it('opens one object alone, with the path back, and offers the matches outside it', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    fireEvent.click(within(item('$.customer')!).getByRole('button', { name: 'Open alone', hidden: true }));
    await waitFor(() => expect(ids()).toEqual(['$.customer.city', '$.customer.name']));
    expect(new URLSearchParams(seen.location!.search).get('alone')).toBe('$.customer');
    const back = screen.getByRole('navigation', { name: 'Part shown' });
    expect(within(back).getAllByRole('button').map((b) => b.textContent)).toEqual(['$', 'customer']);

    await user.click(screen.getByRole('button', { name: 'Copy JSON' }));
    expect(await navigator.clipboard.readText()).toBe('{\n  "city": "Leeds",\n  "name": "Ada"\n}');

    await user.type(search(), 'jfk');
    await user.click(await screen.findByRole('button', { name: '3 more outside this part' }));
    await waitFor(() => expect(item('$.legs[0].to')).toBeDefined());
    expect(new URLSearchParams(seen.location!.search).get('alone')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Part shown' })).toBeNull();
    expect(search()).toHaveFocus();
  });

  it('opens each level of the path back; $ shows the whole entity', async () => {
    const user = userEvent.setup();
    renderPage(`${BASE}&alone=${encodeURIComponent('$.legs[0]')}`);
    await waitFor(() => expect(ids()).toEqual(['$.legs[0].from', '$.legs[0].m', '$.legs[0].to']));
    const back = screen.getByRole('navigation', { name: 'Part shown' });
    expect(within(back).getAllByRole('button').map((b) => b.textContent)).toEqual(['$', 'legs', '0']);
    await user.click(within(back).getByRole('button', { name: 'legs' }));
    await waitFor(() => expect(ids()).toEqual(['$.legs[0]', '$.legs[1]']));
    await user.click(within(screen.getByRole('navigation', { name: 'Part shown' })).getByRole('button', { name: '$' }));
    await waitFor(() => expect(item('$.amount')).toBeDefined());
    expect(screen.getByRole('tree')).toHaveFocus();
  });

  it('expands and collapses all', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(item('$.legs[1].to')).toBeDefined();
    expect(item('$.customer.city')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(ids()).toEqual(['$.amount', '$.customer', '$.legs', '$.note', '$.secret']);
  });

  it('shows the JSON view without the tree buttons, and counts its matches', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    // The radio itself takes no pointer: its label does.
    await user.click(screen.getByRole('radio', { name: 'JSON' }).closest('label')!);
    const code = await screen.findByRole('textbox', { name: 'JSON of the entity' });
    expect(code).toHaveTextContent('"amount": 12345678901234567890');
    expect(new URLSearchParams(seen.location!.search).get('view')).toBe('json');
    expect(screen.queryByRole('button', { name: 'Expand all' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show unset fields' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy JSON' })).toBeInTheDocument();
    await user.type(search(), 'jfk');
    expect(await screen.findByText('3 matches')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
  });

  it('without a model: no types, Show unset fields off with the reason', async () => {
    models.loadSimpleView.mockRejectedValue(new Error('no model'));
    renderPage();
    await loaded();
    const reason = 'The model of this entity could not be loaded, so the fields it does not have are unknown.';
    const toggle = screen.getByRole('button', { name: 'Show unset fields' });
    await waitFor(() => expect(toggle).toHaveAccessibleDescription(reason));
    expect(toggle).toHaveAttribute('aria-disabled', 'true');
    expect(within(item('$.note')!).queryByTestId('types')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });

  it('says plainly when the entity cannot be found', async () => {
    gateway.load.mockRejectedValue(notFound);
    gateway.loadChanges.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('There is no entity with this id, or you may not see it.')).toBeInTheDocument();
  });

  it('has a header of its own only when not embedded', async () => {
    const { unmount } = renderPage(BASE, { modelRef: REF, embedded: false });
    await loaded();
    const header = screen.getByRole('banner');
    expect(header).toHaveTextContent('shipment.1');
    expect(header).toHaveTextContent('e1');
    expect(within(header).getByRole('button', { name: 'Copy id' })).toBeInTheDocument();
    await waitFor(() => expect(header).toHaveTextContent('SENT'));
    unmount();
    renderPage();
    await loaded();
    expect(screen.queryByRole('banner')).toBeNull();
  });
describe('EntityPage side panel', () => {
  const panel = () => screen.getByRole('complementary', { name: 'Selected field' });

  it('describes the whole entity, then the selected field with its history', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    expect(within(panel()).getByText(/values set\./)).toBeInTheDocument();
    await user.click(item('$.note')!);
    expect(await within(panel()).findByText('History of this field')).toBeInTheDocument();
    const list = await within(panel()).findByRole('list', { name: 'Versions that changed the field' });
    await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(2));
    const [newest, oldest] = within(list).getAllByRole('button');
    expect(newest).toHaveTextContent('"via JFK"');
    expect(oldest).toHaveTextContent('"old"');
    await user.click(oldest);
    expect(new URLSearchParams(seen.location!.search).get('v')).toBe('a');
  });

  it('copies the path from the panel', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(item('$.note')!);
    await user.click(within(panel()).getByRole('button', { name: 'Copy path' }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('$.note'));
  });

  it('clears the selected field with Escape, unless the focus is in a text field', async () => {
    const user = userEvent.setup();
    renderPage(`${BASE}&field=${encodeURIComponent('$.note')}`);
    await loaded();
    await waitFor(() => expect(field()).toBe('$.note'));
    await user.click(search());
    await user.keyboard('{Escape}');
    expect(field()).toBe('$.note');
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(field()).toBeNull());
    expect(within(panel()).getByText(/values set\./)).toBeInTheDocument();
  });

  it('replaces the history entry when Escape clears the field', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(item('$.note')!);
    await waitFor(() => expect(field()).toBe('$.note'));
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(field()).toBeNull());
    seen.back!();
    await waitFor(() => expect(field()).toBeNull());
  });

  it('keeps the focus on the page when the panel lets go of the field', async () => {
    const user = userEvent.setup();
    renderPage(`${BASE}&field=${encodeURIComponent('$.note')}`);
    await loaded();
    await user.click(within(panel()).getByRole('button', { name: 'Whole entity' }));
    await waitFor(() => expect(field()).toBeNull());
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(screen.getByRole('tree')).toHaveFocus();
  });

  it('keeps the focus on the chosen element in the list of siblings', async () => {
    const user = userEvent.setup();
    renderPage(`${BASE}&field=${encodeURIComponent('$.legs[0].from')}`);
    await loaded();
    const list = await within(panel()).findByRole('list', { name: 'The same field in every element' });
    const second = within(list).getAllByRole('button')[1];
    await user.click(second);
    await waitFor(() => expect(field()).toBe('$.legs[1].from'));
    expect(document.activeElement).not.toBe(document.body);
    expect(panel().contains(document.activeElement)).toBe(true);
  });

  it('keeps the focus when Escape is pressed in the value box', async () => {
    const user = userEvent.setup();
    renderPage(`${BASE}&field=${encodeURIComponent('$.note')}`);
    await loaded();
    const box = await within(panel()).findByRole('region', { name: 'Value of $.note' });
    box.focus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(field()).toBeNull());
    expect(document.activeElement).not.toBe(document.body);
  });

  it('ignores Escape while the page is in a hidden tab', async () => {
    const user = userEvent.setup();
    renderPage(`${BASE}&field=${encodeURIComponent('$.note')}`);
    await loaded();
    document.querySelector('.entity-page')!.parentElement!.classList.add('ant-tabs-tabpane-hidden');
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('{Escape}');
    expect(field()).toBe('$.note');
  });

  it('keeps the panel hidden while the page is open', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(screen.getByRole('button', { name: 'Hide the side panel' }));
    await user.click(item('$.note')!);
    expect(screen.getByRole('button', { name: 'Show the side panel' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('History of this field')).toBeNull();
  });
});
});

describe('EntityPage timeline', () => {
  const versionsBox = () => screen.findByRole('listbox', { name: 'Versions' });
  const version = (name: RegExp) => within(screen.getByRole('listbox', { name: 'Versions' })).getByRole('option', { name });
  const v = () => new URLSearchParams(seen.location!.search).get('v');

  it('shows the versions between the notices and the toolbar; a click opens one, Back returns', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    const box = await versionsBox();
    await waitFor(() => expect(within(box).getAllByRole('option')).toHaveLength(2));
    const notices = screen.getByRole('status');
    expect(notices.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(box.compareDocumentPosition(search()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(version(/^Version 2,/)).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('button', { name: 'Workflow events' })).toBeNull();

    await user.click(version(/^Version 1,/));
    expect(v()).toBe('a');
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"old"'));
    expect(version(/^Version 1,/)).toHaveAttribute('aria-selected', 'true');
    await user.click(version(/^Version 2,/));
    // The latest version has no v in the address.
    expect(v()).toBeNull();
    seen.back!();
    await waitFor(() => expect(v()).toBe('a'));
  });

  it('opens the previous and next version with [ and ], not while typing in the search', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await versionsBox();
    await waitFor(() => expect(version(/^Version 2,/)).toHaveAttribute('aria-selected', 'true'));
    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard('[[');
    expect(v()).toBe('a');
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"old"'));
    await user.keyboard(']');
    await waitFor(() => expect(v()).toBeNull());
    seen.back!();
    await waitFor(() => expect(v()).toBe('a'));
    await user.click(search());
    await user.keyboard(']');
    expect(v()).toBe('a');
    expect(search()).toHaveValue(']');
  });

  it('loads no other version while no field is selected', async () => {
    renderPage();
    await loaded();
    await versionsBox();
    await new Promise((r) => setTimeout(r, 20));
    expect(gateway.load.mock.calls.filter(([, o]) => (o as { transactionId?: string } | undefined)?.transactionId)).toEqual([]);
    expect(screen.queryByRole('list', { name: 'What the marks say' })).toBeNull();
  });

  it('marks the versions that changed the selected field, with the legend', async () => {
    renderPage(`${BASE}&field=${encodeURIComponent('$.customer.name')}`);
    await loaded();
    await versionsBox();
    expect(screen.getByRole('list', { name: 'What the marks say' })).toBeInTheDocument();
    await waitFor(() => expect(version(/^Version 2,/)).toHaveAccessibleName(/, changed this field$/));
    await waitFor(() => expect(version(/^Version 1,/)).toHaveAccessibleName(/, did not change it$/));
    // The panel and the timeline share one loader: each version is loaded once.
    const calls = gateway.load.mock.calls.filter(([, o]) => (o as { transactionId?: string } | undefined)?.transactionId === 'a');
    expect(calls).toHaveLength(1);
  });

  it('shows the deletion as the last entry, which cannot be opened', async () => {
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === undefined) throw notFound;
      return envelope(o.transactionId, LATEST);
    });
    gateway.loadChanges.mockResolvedValue([
      change('', 'DELETE', '2026-12-03T09:15:00Z', 'bob'), change('b', 'UPDATE', T2), change('a', 'CREATE', T1),
    ]);
    renderPage();
    await loaded();
    const box = await versionsBox();
    await waitFor(() => expect(within(box).getAllByRole('option')).toHaveLength(3));
    const gone = within(box).getAllByRole('option')[2];
    expect(gone).toHaveAccessibleName(/^Deleted, .*, bob$/);
    expect(gone).toHaveAttribute('aria-disabled', 'true');
  });

  it('says when the versions could not be loaded, still shows the data, and tries again', async () => {
    const user = userEvent.setup();
    gateway.loadChanges.mockRejectedValue(new Error('down'));
    renderPage();
    await loaded();
    expect(await screen.findByText('The versions could not be loaded.', { exact: false })).toBeInTheDocument();
    expect(item('$.note')).toBeDefined();
    gateway.loadChanges.mockResolvedValue([change('b', 'UPDATE', T2), change('a', 'CREATE', T1)]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    const box = await versionsBox();
    await waitFor(() => expect(within(box).getAllByRole('option')).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText('The versions could not be loaded.', { exact: false })).toBeNull());
  });
});
