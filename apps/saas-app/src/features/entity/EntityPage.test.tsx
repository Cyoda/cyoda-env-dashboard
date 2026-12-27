import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Route, RouterProvider, Routes, useLocation, useNavigate, type Location } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { placeOf } from '../../addresses';
import { parseExact } from '../../api/exactJson';
import { redirectToLogin } from '../../api/redirect';
import { ENTITY_DRAFT_KEY, SESSION_QUERY_KEY } from '../../auth/session';
import { unsavedWork } from '../../auth/unsavedWork';
import { storeDraft } from './edit/useDraft';
import type { EntityChange } from '../../api/instances';
import { readFindRequest } from '../../api/instances/findRequest';
import { fakeCodeLayout } from '../../components/__tests__/codeLayout';
import { allowRouterRequests } from '../../components/__tests__/dataRouter';
import { formatJson, type Json } from './lib/json';
import { fakeLayout } from './tree/testLayout';

const gateway = { load: vi.fn(), loadChanges: vi.fn(), loadAuditEvents: vi.fn(), save: vi.fn(), loadTransitionNames: vi.fn() };
vi.mock('../../api/instances', () => ({ getInstancesGateway: () => gateway }));
const models = { loadSimpleView: vi.fn(), validateData: vi.fn() };
const workflows = { read: vi.fn() };
vi.mock('../../api/workflows/HttpWorkflowGateway', () => ({ readStoredWorkflows: (...a: unknown[]) => workflows.read(...a) }));
const browser = vi.hoisted(() => ({ keeps: true }));
vi.mock('../../api/exactJson', async (orig) => ({
  ...(await orig<typeof import('../../api/exactJson')>()),
  keepsNumbers: () => browser.keeps,
}));
const stats = { countMatching: vi.fn() };
vi.mock('../../api/entityStats', () => ({ countMatching: (...a: unknown[]) => stats.countMatching(...a) }));
vi.mock('../../api/models', () => ({
  loadSimpleView: (...a: unknown[]) => models.loadSimpleView(...a),
  validateData: (...a: unknown[]) => models.validateData(...a),
}));

import { EntityPage } from './EntityPage';

fakeLayout();
fakeCodeLayout();
allowRouterRequests();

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
const BASE = '/models/shipment/1/entities/e1?entityName=shipment&modelVersion=1&workflowName=wf';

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
const seen: {
  location?: Location;
  back?: () => void;
  forward?: () => void;
  go?: (url: string) => void;
  push?: (url: string) => void;
} = {};
function Spy() {
  seen.location = useLocation();
  const navigate = useNavigate();
  // In act, as the person's own steps: a warning about an update outside act then means something else.
  seen.back = () => act(() => void navigate(-1));
  seen.forward = () => act(() => void navigate(1));
  seen.go = (url) => act(() => void navigate(url, { replace: true }));
  seen.push = (url) => act(() => void navigate(url));
  return null;
}
const field = () => new URLSearchParams(seen.location!.search).get('field');
const href = () => `${seen.location!.pathname}${seen.location!.search}${seen.location!.hash}`;

/** The page as the routes show it: its entity comes from the address. */
function AtEntity() {
  const { entityId } = placeOf(useLocation().pathname);
  return <EntityPage key={entityId} entityId={entityId!} />;
}

const PERSON = 'person-1';

/** True when the page asked the browser to ask before the tab is reloaded or closed. */
const asksOnUnload = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

/** A call answered 401: the app goes to the login page. */
function sessionEnds() {
  const original = window.location;
  Object.defineProperty(window, 'location', {
    value: { href: href(), pathname: seen.location!.pathname, search: seen.location!.search },
    writable: true,
  });
  try {
    redirectToLogin('expired');
  } finally {
    Object.defineProperty(window, 'location', { value: original, writable: true });
  }
}

/**
 * The page in a data router, as in the app, signed in as `person`. Every other address shows "somewhere else".
 *
 * Without antd's own styles, which it would put in the document as about 1,000 rules: jsdom matches every
 * rule for each element whose style a role query or a click looks at, again after every change of the
 * page, at some 15 ms an element. The page's own CSS stays, and with it what the page hides.
 */
function renderPage(url: string | { pathname: string; search: string; state: unknown } = BASE, person = PERSON) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(SESSION_QUERY_KEY, {
    environmentName: 'test',
    provider: { displayName: 'test' },
    person: { id: person, displayName: 'Someone' },
  });
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <>
            <Routes>
              <Route path="/models/:name/:version/entities/:id" element={<AtEntity />} />
              <Route path="/entities/:id" element={<AtEntity />} />
              <Route path="*" element={<p>somewhere else</p>} />
            </Routes>
            <Spy />
          </>
        ),
      },
    ],
    { initialEntries: [url] },
  );
  return render(
    <StyleProvider mock="server">
      <App>
        <QueryClientProvider client={client}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </App>
    </StyleProvider>,
  );
}

const items = () => screen.queryAllByRole('treeitem');
const item = (id: string) => items().find((el) => el.dataset.id === id);
const ids = () => items().map((el) => el.dataset.id);
const search = () => screen.getByRole('searchbox', { name: 'Search names, values and paths' });
const loaded = () => screen.findByRole('treeitem', { name: /amount/ });
const transitions = () => screen.getByRole('button', { name: 'Transitions' });

/** Transitions is there, and off with its reason. */
async function transitionsOff(reason: string) {
  await waitFor(() => expect(transitions()).toHaveAccessibleDescription(reason));
  expect(transitions()).toHaveAttribute('aria-disabled', 'true');
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  browser.keeps = true;
  gateway.loadAuditEvents.mockResolvedValue({ items: [], hasNext: false });
  gateway.loadChanges.mockResolvedValue([change('b', 'UPDATE', T2), change('a', 'CREATE', T1)]);
  gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
    if (o?.transactionId === 'a') return envelope('a', OLDER, 'NEW');
    if (o?.transactionId === undefined || o.transactionId === 'b') return envelope('b', LATEST);
    throw notFound;
  });
  models.loadSimpleView.mockResolvedValue(MODEL);
  models.validateData.mockResolvedValue({ fits: true, message: '' });
  gateway.loadTransitionNames.mockResolvedValue([]);
  workflows.read.mockResolvedValue([]);
  stats.countMatching.mockResolvedValue(3);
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

  it('puts the model of the entity into its address, and stays as it is', async () => {
    let answer: (value: unknown) => void = () => undefined;
    gateway.load.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    renderPage('/entities/e1?x=1');
    const box = search();
    expect(document.title).toBe('Entity e1');
    expect(screen.getByRole('link', { name: 'All models' })).toHaveAttribute('href', '/models');
    await act(async () => answer(envelope('b', LATEST)));
    await loaded();
    await waitFor(() => expect(href()).toBe('/models/shipment/1/entities/e1?x=1'));
    expect(document.title).toBe('shipment 1 · e1');
    // The page was not made anew, and nothing was read twice.
    expect(search()).toBe(box);
    await waitFor(() => expect(gateway.loadAuditEvents).toHaveBeenCalled());
    for (const call of [gateway.load, gateway.loadChanges, gateway.loadAuditEvents, models.loadSimpleView]) expect(call).toHaveBeenCalledTimes(1);
  });

  it('keeps what is open when its address is corrected', async () => {
    renderPage();
    await loaded();
    const row = item('$.customer')!;
    const open = row.getAttribute('aria-expanded');
    await userEvent.setup().click(within(row).getByTestId('value'));
    fireEvent.keyDown(screen.getByRole('tree'), { key: open === 'true' ? 'ArrowLeft' : 'ArrowRight' });
    const now = item('$.customer')!.getAttribute('aria-expanded');
    expect(now).not.toBe(open);
    seen.push!('/entities/e1');
    await waitFor(() => expect(seen.location!.pathname).toBe('/models/shipment/1/entities/e1'));
    expect(item('$.customer')).toHaveAttribute('aria-expanded', now!);
  });

  it('goes by the model of the entity, not by the one in the address', async () => {
    renderPage('/models/other/9/entities/e1?workflowName=wf');
    await loaded();
    await waitFor(() => expect(within(item('$.note')!).getByTestId('types').textContent).toBe('STRING'));
    expect(models.loadSimpleView).toHaveBeenCalledTimes(1);
    expect(models.loadSimpleView).toHaveBeenCalledWith({ entityName: 'shipment', modelVersion: 1 });
    expect(screen.getByRole('link', { name: 'Back to entities' })).toHaveAttribute('href', '/models/shipment/1/entities');
    await waitFor(() => expect(href()).toBe('/models/shipment/1/entities/e1?workflowName=wf'));
  });

  it('opens a deleted entity at its last version, under its model', async () => {
    gateway.loadChanges.mockResolvedValue([change('c', 'DELETE', '2026-12-03T08:00:00Z'), change('b', 'UPDATE', T2), change('a', 'CREATE', T1)]);
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === 'b') return envelope('b', LATEST);
      throw notFound;
    });
    renderPage('/entities/e1');
    await loaded();
    await waitFor(() => expect(href()).toBe('/models/shipment/1/entities/e1'));
    expect(screen.getByRole('banner')).toHaveTextContent('DELETED');
  });

  it('names the browser tab after the first characters of a long id', async () => {
    renderPage('/entities/3f8a1c52-0000-11f0-8000-000000000001');
    await waitFor(() => expect(document.title).toBe('shipment 1 · 3f8a1c52'));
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
    // The page follows the address at once; the location rendered for Spy comes in a transition.
    await waitFor(() => expect(new URLSearchParams(seen.location!.search).get('v')).toBe('a'));
    const params = new URLSearchParams(seen.location!.search);
    expect(params.get('entityName')).toBe('shipment');
    expect(params.get('modelVersion')).toBe('1');
    expect(params.get('workflowName')).toBe('wf');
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
  });

  it('steps with the arrow buttons too', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.type(search(), 'jfk');
    expect(await screen.findByText('3 matches')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous match' }));
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous match' }));
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next match' }));
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    expect(search()).toHaveValue('jfk');
  });

  it('opens the matches of a query typed before the entity is there', async () => {
    const user = userEvent.setup();
    let answer: () => void = () => {};
    gateway.load.mockImplementation(
      (_id: string, o?: { transactionId?: string }) =>
        new Promise((resolve) => {
          answer = () => resolve(envelope(o?.transactionId ?? 'b', LATEST));
        }),
    );
    renderPage();
    await user.type(search(), 'lhr');
    answer();
    await waitFor(() => expect(item('$.legs[0].from')).toBeDefined());
  });

  it('opens the matches again in another version, after a Collapse all', async () => {
    const user = userEvent.setup();
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) =>
      o?.transactionId === 'a' ? envelope('a', '{"legs":[{"from":"LHR"}],"note":"old"}', 'NEW') : envelope('b', LATEST),
    );
    renderPage();
    await loaded();
    await user.type(search(), 'lhr');
    await waitFor(() => expect(item('$.legs[0].from')).toBeDefined());
    await user.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(item('$.legs[0].from')).toBeUndefined();
    await user.click(within(await screen.findByRole('listbox', { name: 'Versions' })).getByRole('option', { name: /^Version 1,/ }));
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"old"'));
    await waitFor(() => expect(item('$.legs[0].from')).toBeDefined());
  });

  it('leaves the focus in a dialog when / is pressed there', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const inside = document.createElement('button');
    dialog.append(inside);
    document.body.append(dialog);
    inside.focus();
    await user.keyboard('/');
    expect(inside).toHaveFocus();
    dialog.remove();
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
    expect(await screen.findAllByText('Copied')).not.toHaveLength(0);
  });

  it('says every copy politely, in the page\'s status region', async () => {
    renderPage();
    await loaded();
    const status = () => screen.getAllByRole('status')[0];
    const clipboard = (works: boolean) => {
      const writeText = works ? vi.fn().mockResolvedValue(undefined) : vi.fn().mockRejectedValue(new Error('denied'));
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    };
    clipboard(true);
    fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }));
    await waitFor(() => expect(status()).toHaveTextContent('Copied'));
    clipboard(false);
    fireEvent.click(screen.getByRole('button', { name: 'Copy transaction id a' }));
    await waitFor(() => expect(status()).toHaveTextContent('Could not copy'));
    clipboard(true);
    fireEvent.click(screen.getByRole('button', { name: 'Copy id' }));
    await waitFor(() => expect(status()).toHaveTextContent('Copied'));
  });

  it('copies the transaction of a version from the timeline, says so, and stays on the version shown', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(screen.getByRole('button', { name: 'Copy transaction id a' }));
    expect(await navigator.clipboard.readText()).toBe('a');
    expect(await screen.findAllByText('Copied')).not.toHaveLength(0);
    expect(new URLSearchParams(seen.location!.search).get('v')).toBeNull();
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

  it('says when the part in the link does not exist, shows the whole entity and drops the part from the link', async () => {
    renderPage(`${BASE}&alone=${encodeURIComponent('$.gone')}`);
    await loaded();
    expect(await screen.findByText('The part $.gone does not exist in this version. This is the whole entity.')).toBeInTheDocument();
    await waitFor(() => expect(new URLSearchParams(seen.location!.search).get('alone')).toBeNull());
    expect(screen.queryByRole('navigation', { name: 'Part shown' })).toBeNull();
  });

  it('offers the matches outside the part in the tree only, which counts them', async () => {
    const user = userEvent.setup();
    renderPage(`${BASE}&alone=${encodeURIComponent('$.customer')}`);
    await waitFor(() => expect(ids()).toEqual(['$.customer.city', '$.customer.name']));
    await user.type(search(), 'jfk');
    expect(await screen.findByRole('button', { name: '3 more outside this part' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'JSON' }).closest('label')!);
    await screen.findByRole('textbox', { name: 'JSON of $.customer' });
    expect(screen.queryByRole('button', { name: /outside this part/ })).toBeNull();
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

  it.each([
    [BASE, 'Back to entities', '/models/shipment/1/entities'],
    ['/entities/e1?x=1', 'All models', '/models'],
  ])('says plainly when the entity cannot be found (403), with one way back, at %s', async (url, name, to) => {
    gateway.load.mockRejectedValue({ response: { status: 403 } });
    gateway.loadChanges.mockResolvedValue([]);
    renderPage(url);
    expect(await screen.findByText('There is no entity with this id, or you may not see it.')).toBeInTheDocument();
    const back = screen.getAllByRole('link').filter((a) => /^(Back to entities|All models)$/.test(a.textContent!));
    expect(back).toHaveLength(1);
    expect(back[0]).toHaveTextContent(name);
    expect(back[0]).toHaveAttribute('href', to);
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(href()).toBe(url);
  });

  it('leaves the address alone when the entity could not be loaded', async () => {
    gateway.load.mockRejectedValue({ response: { status: 500 } });
    renderPage('/entities/e1');
    expect(await screen.findByText('The entity could not be loaded.')).toBeInTheDocument();
    expect(href()).toBe('/entities/e1');
  });

  it('has the header: the id as the heading, with copy and state; the model is in the bar', async () => {
    renderPage('/entities/e1');
    await loaded();
    const header = screen.getByRole('banner');
    const heading = within(header).getByRole('heading', { level: 1, name: 'e1' });
    expect(heading.querySelector('code')).toHaveTextContent('e1');
    expect(header).not.toHaveTextContent('shipment');
    expect(within(header).getByRole('button', { name: 'Copy id' })).toBeInTheDocument();
    await waitFor(() => expect(header).toHaveTextContent('SENT'));
    expect(screen.getByRole('link', { name: 'Back to entities' })).toHaveAttribute('href', '/models/shipment/1/entities');
  });

describe('EntityPage side panel', () => {
  const panel = () => screen.getByRole('complementary', { name: 'Selected field' });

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

  it('deselects the field with Deselect (Esc), shows the whole entity, and puts the focus on the tree', async () => {
    const user = userEvent.setup();
    renderPage(`${BASE}&field=${encodeURIComponent('$.note')}`);
    await loaded();
    await user.click(within(panel()).getByRole('button', { name: 'Deselect (Esc)' }));
    await waitFor(() => expect(field()).toBeNull());
    expect(within(panel()).getByText(/values set\./)).toBeInTheDocument();
    expect(within(panel()).getByText('deselect the field')).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(screen.getByRole('tree')).toHaveFocus();
  });

  it('deselects the field by a second click on its row, in place in the history', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(within(item('$.note')!).getByTestId('value'));
    await waitFor(() => expect(field()).toBe('$.note'));
    expect(within(panel()).getByText('$.note')).toBeInTheDocument();
    await user.click(within(item('$.note')!).getByTestId('name'));
    await waitFor(() => expect(field()).toBeNull());
    expect(item('$.note')).toHaveAttribute('aria-selected', 'false');
    expect(within(panel()).getByText(/values set\./)).toBeInTheDocument();
    expect(screen.getByRole('tree')).toHaveFocus();
    // As Escape: the entry of the field is replaced, so Back goes to where the page was before the field.
    seen.back!();
    await waitFor(() => expect(field()).toBeNull());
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

  it('shows and copies the field the keys just selected, before anything else runs', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(within(item('$.amount')!).getByTestId('value'));
    await waitFor(() => expect(within(panel()).getByText('$.amount')).toBeInTheDocument());
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const path = () => panel().querySelector('.entity-side__path')?.textContent;
    // As in a browser: the key and the click are events of their own, and only the microtasks run
    // between them, not the work React has put off (act would run that too).
    const actEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
    try {
      screen.getByRole('tree').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      for (let i = 0; i < 50; i++) await Promise.resolve();
      expect(item('$.customer')).toHaveAttribute('aria-selected', 'true');
      expect(path()).toBe('$.customer');
      within(panel()).getByRole('button', { name: 'Copy path' }).click();
      expect(writeText).toHaveBeenLastCalledWith('$.customer');
    } finally {
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = actEnvironment;
    }
    await waitFor(() => expect(field()).toBe('$.customer'));
  });

  it('keeps the panel hidden while the page is open', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(screen.getByRole('button', { name: 'Hide side panel' }));
    await user.click(item('$.note')!);
    expect(screen.getByRole('button', { name: 'Show side panel' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('History of this field')).toBeNull();
    // Nothing of it is left beside the data.
    expect(screen.queryByRole('complementary', { name: 'Selected field' })).toBeNull();
  });

  it('gives the focus to the button that brings the panel back, and the other way round', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    const hide = screen.getByRole('button', { name: 'Hide side panel' });
    expect(hide).toHaveAttribute('aria-expanded', 'true');
    expect(hide).not.toHaveFocus();
    await user.click(hide);
    expect(screen.getByRole('button', { name: 'Show side panel' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Hide side panel' })).toHaveFocus();
    expect(panel()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show side panel' })).toBeNull();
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

  it('keeps the tree, the focus and a hidden panel while another version loads', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const waiting = new Promise<void>((resolve) => (release = resolve));
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === 'a') {
        await waiting;
        return envelope('a', OLDER, 'NEW');
      }
      return envelope('b', LATEST);
    });
    renderPage();
    await loaded();
    await versionsBox();
    await waitFor(() => expect(version(/^Version 2,/)).toHaveAttribute('aria-selected', 'true'));
    await user.click(screen.getByRole('button', { name: 'Hide side panel' }));
    screen.getByRole('tree').focus();
    await user.keyboard('[[');
    expect(v()).toBe('a');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Loading version 1…'));
    expect(screen.getByRole('tree')).toHaveFocus();
    expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"via JFK"');
    expect(screen.queryByText(/This is version/)).toBeNull();
    release();
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"old"'));
    expect(screen.getByRole('tree')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Show side panel' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('status')).not.toHaveTextContent('Loading');
    expect(screen.getByRole('status')).toHaveTextContent('This is version 1 of 2');
  });

  it('says when a listed version could not be loaded, shows the latest, and tries again', async () => {
    const user = userEvent.setup();
    let fail = true;
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === 'a') {
        if (fail) throw { response: { status: 500 } };
        return envelope('a', OLDER, 'NEW');
      }
      return envelope('b', LATEST);
    });
    renderPage(`${BASE}&v=a`);
    expect(await screen.findByText('Version 1 could not be loaded. This is the latest one.')).toBeInTheDocument();
    expect(screen.queryByText(/was not found/)).toBeNull();
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"via JFK"'));
    fail = false;
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"old"'));
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it('says a listed version that cyoda-go does not find was not found', async () => {
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === 'a') throw notFound;
      return envelope('b', LATEST);
    });
    renderPage(`${BASE}&v=a`);
    expect(await screen.findByText('The version in this link was not found. This is the latest one.')).toBeInTheDocument();
  });

  it('reads loopback first for a save that ran only automatic transitions, by the entity\'s workflow', async () => {
    const make = (transition: string, from: string, to: string) => ({
      auditEventType: 'StateMachine', severity: 'INFO', utcTime: T2, transactionId: 'b', eventType: 'TRANSITION_MAKE',
      state: from, data: { transition, newState: to, workflowName: 'wf' },
    });
    gateway.loadAuditEvents.mockResolvedValue({ items: [make('Check', 'NEW', 'SENT')], hasNext: false });
    workflows.read.mockResolvedValue([
      { version: '1.0', name: 'wf', initialState: 'NEW', states: { NEW: { transitions: [{ name: 'Check', next: 'SENT', manual: false }] } } },
    ]);
    renderPage();
    await loaded();
    await versionsBox();
    await waitFor(() => expect(version(/^Version 2,/)).toHaveAccessibleName(/^Version 2, loopback, then Check, SENT,/));
  });

  it('reads the save of a loaded version as cyoda-go names it, over the workflow', async () => {
    gateway.loadAuditEvents.mockResolvedValue({
      items: [{
        auditEventType: 'StateMachine', severity: 'INFO', utcTime: T2, transactionId: 'b', eventType: 'TRANSITION_MAKE',
        state: 'NEW', data: { transition: 'Send', newState: 'SENT', workflowName: 'wf' },
      }],
      hasNext: false,
    });
    // The workflow would call Send manual: the save named it. cyoda-go says it did not.
    workflows.read.mockResolvedValue([
      { version: '1.0', name: 'wf', initialState: 'NEW', states: { NEW: { transitions: [{ name: 'Send', next: 'SENT', manual: true }] } } },
    ]);
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === 'a') return envelope('a', OLDER, 'NEW');
      const latest = envelope('b', LATEST);
      return { ...latest, meta: { ...latest.meta, transitionForLatestSave: 'loopback' } };
    });
    renderPage();
    await loaded();
    await versionsBox();
    await waitFor(() => expect(version(/^Version 2,/)).toHaveAccessibleName(/^Version 2, loopback, then Send, SENT,/));
  });

  it('gives the shown and the latest version their state from the entity when the audit failed', async () => {
    const user = userEvent.setup();
    gateway.loadAuditEvents.mockRejectedValue(new Error('down'));
    renderPage();
    await loaded();
    await versionsBox();
    await waitFor(() => expect(version(/^Version 2,/)).toHaveAccessibleName(/^Version 2, loopback, SENT,/));
    expect(version(/^Version 1,/)).not.toHaveAccessibleName(/NEW/);
    await user.click(version(/^Version 1,/));
    await waitFor(() => expect(version(/^Version 1,/)).toHaveAccessibleName(/^Version 1, Created, NEW,/));
    expect(version(/^Version 2,/)).toHaveAccessibleName(/^Version 2, loopback, SENT,/);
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

  it('says when the states of the versions could not be loaded, still lists the versions, and tries again', async () => {
    const user = userEvent.setup();
    gateway.loadAuditEvents.mockRejectedValue(new Error('down'));
    renderPage();
    await loaded();
    const said = 'The states and transitions of the versions could not be loaded.';
    expect(await screen.findByText(said, { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(/^The versions could not be loaded\./)).toBeNull();
    const box = await versionsBox();
    expect(within(box).getAllByRole('option')).toHaveLength(2);
    gateway.loadAuditEvents.mockResolvedValue({ items: [], hasNext: false });
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(said, { exact: false })).toBeNull());
  });

  it('keeps the mark of a version that failed to load "not compared yet", and tries again', async () => {
    const user = userEvent.setup();
    let fail = true;
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === 'a') {
        if (fail) throw new Error('down');
        return envelope('a', OLDER, 'NEW');
      }
      return envelope('b', LATEST);
    });
    renderPage(`${BASE}&field=${encodeURIComponent('$.customer.name')}`);
    await loaded();
    await versionsBox();
    expect(await screen.findByText('Version 1 could not be loaded.', { exact: false })).toBeInTheDocument();
    expect(version(/^Version 1,/)).toHaveAccessibleName(/, not compared yet$/);
    expect(version(/^Version 2,/)).toHaveAccessibleName(/, not compared yet$/);
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(version(/^Version 1,/)).toHaveAccessibleName(/, did not change it$/));
    expect(version(/^Version 2,/)).toHaveAccessibleName(/, changed this field$/);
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

describe('EntityPage compare', () => {
  // Against LATEST: amount and customer.city changed, legs[0].m added.
  const OLD =
    '{"amount":1,"customer":{"city":"York","name":"Ada"},"legs":[{"from":"LHR","to":"JFK"},{"from":"JFK","to":"SFO"}],"note":"via JFK","secret":"private-note-value"}';
  const TX = ['a', 'b', 'c'];
  const day = (i: number) => `2026-12-0${i + 1}T10:00:00Z`;
  /** The versions, oldest first, as a, b and c; the last one is the latest. */
  function versionsOf(texts: string[], hold: Partial<Record<string, Promise<never>>> = {}) {
    const txs = TX.slice(0, texts.length);
    gateway.loadChanges.mockResolvedValue(txs.map((tx, i) => change(tx, i === 0 ? 'CREATE' : 'UPDATE', day(i))).reverse());
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      const tx = o?.transactionId ?? txs[txs.length - 1];
      if (o?.transactionId !== undefined && hold[tx]) return hold[tx];
      const i = txs.indexOf(tx);
      if (i < 0) throw notFound;
      return envelope(tx, texts[i]);
    });
  }
  const compareButton = () => screen.getByRole('button', { name: 'Compare' });
  const ready = () => waitFor(() => expect(compareButton()).not.toHaveAttribute('aria-disabled'));
  const withTx = () => new URLSearchParams(seen.location!.search).get('with');
  const line = () => screen.getByRole('group', { name: 'Comparison' });
  const said = () => line().querySelector('[aria-live="polite"]')!;

  it('takes the version before the shown one; Compare again turns it off, Back on', async () => {
    const user = userEvent.setup();
    versionsOf([OLD, OLDER, LATEST]);
    renderPage();
    await loaded();
    await ready();
    expect(compareButton()).toHaveAttribute('aria-pressed', 'false');
    await user.click(compareButton());
    expect(withTx()).toBe('b');
    expect(compareButton()).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(item('$.note')).toHaveTextContent('version 2: "old"'));
    expect(item('$.customer')).toHaveTextContent('only in this version');
    expect(screen.getByRole('tree')).not.toHaveTextContent(/\bwas\b/);
    await user.click(compareButton());
    expect(withTx()).toBeNull();
    expect(screen.queryByRole('group', { name: 'Comparison' })).toBeNull();
    seen.back!();
    await waitFor(() => expect(withTx()).toBe('b'));
  });

  it('on version 1 takes the next one', async () => {
    const user = userEvent.setup();
    versionsOf([OLD, OLDER, LATEST]);
    renderPage(`${BASE}&v=a`);
    await loaded();
    await ready();
    await user.click(compareButton());
    expect(withTx()).toBe('b');
    expect(new URLSearchParams(seen.location!.search).get('v')).toBe('a');
  });

  it('with one version only, is off with the reason', async () => {
    versionsOf([LATEST]);
    renderPage();
    await loaded();
    await waitFor(() => expect(compareButton()).toHaveAccessibleDescription('There is only one version.'));
    expect(compareButton()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(compareButton());
    expect(withTx()).toBeNull();
  });

  it('lists the other versions without the shown one; choosing one is a new place in the history', async () => {
    versionsOf([OLD, OLDER, LATEST]);
    renderPage(`${BASE}&with=b`);
    await loaded();
    await waitFor(() => expect(said()).toHaveTextContent(/^\d+ changes$/));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Compare with' }));
    const listed = [...document.querySelectorAll('.ant-select-item-option')].map((el) => el.textContent);
    expect(listed).toHaveLength(2);
    expect(listed[0]).toMatch(/^version 2, \d+ \w+ [\d: ]+$/);
    expect(listed[1]).toMatch(/^version 1, \d+ \w+ [\d: ]+$/);
    fireEvent.click(document.querySelector('.ant-select-item-option[title^="version 1,"]')!);
    await waitFor(() => expect(withTx()).toBe('a'));
    await waitFor(() => expect(said()).toHaveTextContent(/^3 changes$/));
    seen.back!();
    await waitFor(() => expect(withTx()).toBe('b'));
  });

  it('switches comparing off when ?with= is the shown version, unknown, or the deletion', async () => {
    versionsOf([OLD, OLDER, LATEST]);
    const first = renderPage(`${BASE}&v=b&with=b`);
    await loaded();
    await waitFor(() => expect(withTx()).toBeNull());
    expect(new URLSearchParams(seen.location!.search).get('v')).toBe('b');
    await ready();
    expect(compareButton()).toHaveAttribute('aria-pressed', 'false');
    // Replaced: Back does not bring it back.
    seen.back!();
    await new Promise((r) => setTimeout(r, 20));
    expect(withTx()).toBeNull();

    first.unmount();
    versionsOf([OLD, OLDER, LATEST]);
    const second = renderPage(`${BASE}&with=zzz`);
    await loaded();
    await waitFor(() => expect(withTx()).toBeNull());

    second.unmount();
    versionsOf([OLD, LATEST]);
    gateway.loadChanges.mockResolvedValue([change('d', 'DELETE', day(2)), change('b', 'UPDATE', day(1)), change('a', 'CREATE', day(0))]);
    renderPage(`${BASE}&with=d`);
    await loaded();
    await waitFor(() => expect(withTx()).toBeNull());
  });

  it('counts the changes, steps through them opening closed parents, and keeps only the changes', async () => {
    const user = userEvent.setup();
    versionsOf([OLD, LATEST]);
    renderPage();
    await loaded();
    await ready();
    await user.click(compareButton());
    await waitFor(() => expect(said()).toHaveTextContent(/^3 changes$/));
    expect(item('$.customer')).toHaveTextContent('1 change inside');
    expect(item('$.customer.city')).toBeUndefined();
    await user.click(within(line()).getByRole('button', { name: 'Next change' }));
    expect(item('$.amount')).toHaveAttribute('aria-selected', 'true');
    expect(said()).toHaveTextContent(/^1 of 3 changes$/);
    await user.click(within(line()).getByRole('button', { name: 'Next change' }));
    expect(item('$.customer.city')).toHaveAttribute('aria-selected', 'true');
    expect(item('$.customer.city')).toHaveTextContent('version 1: "York"');
    await user.click(within(line()).getByRole('button', { name: 'Next change' }));
    expect(item('$.legs[0].m')).toHaveAttribute('aria-selected', 'true');
    expect(item('$.legs[0].m')).toHaveTextContent('only in this version');
    expect(field()).toBe('$.legs[0].m');
    await user.click(within(line()).getByRole('button', { name: 'Next change' }));
    expect(item('$.amount')).toHaveAttribute('aria-selected', 'true');
    await user.click(within(line()).getByRole('button', { name: 'Previous change' }));
    expect(field()).toBe('$.legs[0].m');

    // Stepping replaced the field: Back goes to the page before Compare.
    seen.back!();
    await waitFor(() => expect(withTx()).toBeNull());
    expect(field()).toBeNull();
  });

  it('keeps only the changes, with Only matches the rows that pass both, and steps past the rows they hide', async () => {
    const user = userEvent.setup();
    versionsOf([OLD, LATEST]);
    renderPage(`${BASE}&with=a`);
    await loaded();
    await waitFor(() => expect(said()).toHaveTextContent(/^3 changes$/));
    await user.click(within(line()).getByRole('button', { name: 'Only changes' }));
    expect(within(line()).getByRole('button', { name: 'Only changes' })).toHaveAttribute('aria-pressed', 'true');
    expect(ids()).toEqual(['$.amount', '$.customer', '$.customer.city', '$.legs', '$.legs[0]', '$.legs[0].m']);

    await user.type(search(), 'leeds');
    await user.click(await screen.findByRole('button', { name: 'Only matches' }));
    await waitFor(() => expect(ids()).toEqual(['$.customer', '$.customer.city']));
    // $.amount and $.legs[0].m are hidden: the steps go to the one change on show.
    await user.click(within(line()).getByRole('button', { name: 'Next change' }));
    expect(field()).toBe('$.customer.city');
    expect(said()).toHaveTextContent(/^2 of 3 changes$/);
    await user.click(within(line()).getByRole('button', { name: 'Next change' }));
    expect(field()).toBe('$.customer.city');
  });

  it('ends Only changes with the comparison, also when Back ends it', async () => {
    const user = userEvent.setup();
    versionsOf([OLD, LATEST]);
    renderPage();
    await loaded();
    await ready();
    await user.click(compareButton());
    await waitFor(() => expect(said()).toHaveTextContent(/^3 changes$/));
    await user.click(within(line()).getByRole('button', { name: 'Only changes' }));
    seen.back!();
    await waitFor(() => expect(withTx()).toBeNull());
    await waitFor(() => expect(item('$.secret')).toBeDefined());
    seen.forward!();
    await waitFor(() => expect(said()).toHaveTextContent(/^3 changes$/));
    expect(within(line()).getByRole('button', { name: 'Only changes' })).toHaveAttribute('aria-pressed', 'false');
    expect(item('$.secret')).toBeDefined();
  });

  it('lets go of a row only the other version has when another version is chosen', async () => {
    const gone = LATEST.replace('"legs":[', '"gone":1,"legs":[');
    versionsOf([gone, LATEST.replace('"via JFK"', '"b"'), LATEST]);
    renderPage(`${BASE}&with=a&field=${encodeURIComponent('$.gone')}`);
    await waitFor(() => expect(item('$.gone')).toHaveAttribute('aria-selected', 'true'));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Compare with' }));
    fireEvent.click(document.querySelector('.ant-select-item-option[title^="version 2,"]')!);
    await waitFor(() => expect(withTx()).toBe('b'));
    expect(field()).toBeNull();
    expect(screen.queryByText(/does not exist/)).toBeNull();
  });

  it('says "No differences" in words', async () => {
    const user = userEvent.setup();
    versionsOf([LATEST, LATEST]);
    renderPage();
    await loaded();
    await ready();
    await user.click(compareButton());
    await waitFor(() => expect(said()).toHaveTextContent(/^No differences$/));
    expect(said()).toHaveAttribute('aria-live', 'polite');
  });

  it('says "Comparing…" while the other version loads, never 0 changes', async () => {
    const user = userEvent.setup();
    versionsOf([OLD, LATEST], { a: new Promise<never>(() => {}) });
    renderPage();
    await loaded();
    await ready();
    await user.click(compareButton());
    await waitFor(() => expect(said()).toHaveTextContent(/^Comparing…$/));
    expect(screen.queryByText(/0 changes|No differences/)).toBeNull();
  });

  it('says when the other version could not be loaded, and tries again', async () => {
    const user = userEvent.setup();
    let fail = true;
    versionsOf([OLD, LATEST]);
    const load = gateway.load.getMockImplementation()!;
    gateway.load.mockImplementation(async (id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === 'a' && fail) throw new Error('down');
      return load(id, o);
    });
    renderPage(`${BASE}&with=a`);
    await loaded();
    await waitFor(() => expect(said()).toHaveTextContent('Version 1 could not be loaded.'));
    fail = false;
    await user.click(within(line()).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(said()).toHaveTextContent(/^3 changes$/));
  });

  it('shows removed elements and fields as rows "only in version 1", selectable, without Copy path', async () => {
    const user = userEvent.setup();
    const before = LATEST.replace('"legs":[', '"gone":1,"legs":[').replace('"to":"SFO"}]', '"to":"SFO"},{"from":"SFO","to":"LAX"}]');
    versionsOf([before, LATEST]);
    renderPage(`${BASE}&with=a`);
    await loaded();
    await waitFor(() => expect(said()).toHaveTextContent(/^2 changes$/));
    expect(item('$.gone')).toHaveTextContent('only in version 1');
    await user.click(within(line()).getByRole('button', { name: 'Next change' }));
    expect(item('$.gone')).toHaveAttribute('aria-selected', 'true');
    await user.click(within(line()).getByRole('button', { name: 'Next change' }));
    expect(item('$.legs[-3]')).toHaveTextContent('only in version 1');
    expect(field()).toBe('$.legs[-3]');
    expect(screen.getByText('This field is only in version 1.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy path' })).toBeNull();
    expect(screen.queryByText(/does not exist/)).toBeNull();
    // No row action on it either.
    expect(within(item('$.legs[-3]')!).queryByRole('button', { name: 'Path', hidden: true })).toBeNull();
    // Compare off lets go of it.
    await user.click(compareButton());
    await waitFor(() => expect(field()).toBeNull());
    expect(screen.queryByText(/does not exist/)).toBeNull();
  });

  it('selects a removed row named in the address once the comparison is there', async () => {
    const before = LATEST.replace('"to":"SFO"}]', '"to":"SFO"},{"from":"SFO","to":"LAX"}]');
    versionsOf([before, LATEST]);
    const notices: string[] = [];
    const watch = new MutationObserver(() => {
      if (document.body.textContent?.includes('does not exist')) notices.push('seen');
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    renderPage(`${BASE}&with=a&field=${encodeURIComponent('$.legs[-3]')}`);
    await waitFor(() => expect(item('$.legs[-3]')).toHaveAttribute('aria-selected', 'true'));
    watch.disconnect();
    expect(notices).toEqual([]);
    expect(screen.getByText('This field is only in version 1.')).toBeInTheDocument();
  });

  it('opens what only the other version has with Expand all', async () => {
    const user = userEvent.setup();
    const before = LATEST.replace('"to":"SFO"}]', '"to":"SFO"},{"from":"SFO","to":"LAX"}]');
    versionsOf([before, LATEST]);
    renderPage(`${BASE}&with=a`);
    await loaded();
    await waitFor(() => expect(said()).toHaveTextContent(/^1 change$/));
    await user.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(item('$.legs[-3].to')).toHaveTextContent('only in version 1');
  });

  it('says why Compare is off when the versions could not be loaded', async () => {
    gateway.loadChanges.mockRejectedValue(new Error('down'));
    renderPage();
    await loaded();
    await waitFor(() =>
      expect(compareButton()).toHaveAccessibleDescription('Compare needs the list of versions, which could not be loaded.'),
    );
    expect(compareButton()).toHaveAttribute('aria-disabled', 'true');
  });

  it('does not show Compare in the JSON view; back in the tree it is still on', async () => {
    const user = userEvent.setup();
    versionsOf([OLD, LATEST]);
    renderPage(`${BASE}&with=a`);
    await loaded();
    await waitFor(() => expect(said()).toHaveTextContent(/^3 changes$/));
    await user.click(screen.getByRole('radio', { name: 'JSON' }).closest('label')!);
    await screen.findByRole('textbox', { name: 'JSON of the entity' });
    expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Comparison' })).toBeNull();
    expect(withTx()).toBe('a');
    await user.click(screen.getByRole('radio', { name: 'Tree' }).closest('label')!);
    await loaded();
    expect(compareButton()).toHaveAttribute('aria-pressed', 'true');
    expect(said()).toHaveTextContent(/^3 changes$/);
  });
});

describe('EntityPage editing', () => {
  const editButton = () => screen.getByRole('button', { name: 'Edit' });
  const box = (id: string) => screen.getByRole('textbox', { name: `Value of ${id}` });
  const v = () => new URLSearchParams(seen.location!.search).get('v');

  /** Edit is there, and off with its reason. */
  async function editOff(reason: string) {
    await waitFor(() => expect(editButton()).toHaveAccessibleDescription(reason));
    expect(editButton()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(editButton());
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  }

  async function startEditing() {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await screen.findByRole('button', { name: 'Cancel' });
    return user;
  }

  it('is off on an earlier version, and so are Transitions, each with its reason', async () => {
    renderPage(`${BASE}&v=a`);
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"old"'));
    await transitionsOff('Transitions work on the latest version.');
    await editOff('Editing works on the latest version.');
  });

  it('is off on a deleted entity, and so are Transitions, each with its reason', async () => {
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === undefined) throw notFound;
      return envelope(o.transactionId, LATEST);
    });
    gateway.loadChanges.mockResolvedValue([
      change('', 'DELETE', '2026-12-03T09:15:00Z', 'bob'), change('b', 'UPDATE', T2), change('a', 'CREATE', T1),
    ]);
    renderPage();
    await loaded();
    await transitionsOff('A deleted entity cannot be changed.');
    await editOff('A deleted entity cannot be changed.');
  });

  it('is off without the model', async () => {
    models.loadSimpleView.mockRejectedValue(new Error('no model'));
    renderPage();
    await loaded();
    await editOff('Without the model, values cannot be checked, so editing is off.');
  });

  it('is off in a browser that cannot keep every digit, and so are Transitions, each with its reason', async () => {
    browser.keeps = false;
    renderPage();
    await loaded();
    await transitionsOff('This browser cannot keep every digit of a number, so transitions are off.');
    await editOff('This browser cannot keep every digit of a number, so editing is off.');
  });

  it('edits in the tree, the focus in the first input, versions, Compare and Transitions off meanwhile', async () => {
    const user = await startEditing();
    await waitFor(() => expect(box('$.amount')).toHaveFocus());
    expect(box('$.amount')).toHaveValue('12345678901234567890');
    expect(screen.getByText('Editing the latest version')).toBeInTheDocument();
    const compare = screen.getByRole('button', { name: 'Compare' });
    expect(compare).toHaveAttribute('aria-disabled', 'true');
    expect(compare).toHaveAccessibleDescription('Finish or cancel the edit first.');
    await transitionsOff('Finish or cancel the edit first.');
    await user.click(within(screen.getByRole('listbox', { name: 'Versions' })).getByRole('option', { name: /^Version 1,/ }));
    expect(v()).toBeNull();
    expect(box('$.amount')).toBeInTheDocument();
  });

  it('blocks the review while a value is not valid, and leads to it', async () => {
    const user = await startEditing();
    await user.clear(box('$.amount'));
    await user.type(box('$.amount'), 'abc');
    const fix = screen.getByRole('button', { name: 'Fix 1 value first' });
    await user.click(search());
    await user.click(fix);
    await waitFor(() => expect(box('$.amount')).toHaveFocus());
    // No review opens, and the problem is said.
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/^Fix 1 value first\. \$\.amount: /));
    await user.clear(box('$.amount'));
    await user.type(box('$.amount'), '7');
    const reviewButton = screen.getByRole('button', { name: 'Review changes' });
    expect(reviewButton).not.toHaveAttribute('aria-disabled');
    await user.click(reviewButton);
    expect(await screen.findByRole('dialog', { name: '1 change to save' })).toBeInTheDocument();
  });

  it('asks before Cancel throws changes away', async () => {
    const user = await startEditing();
    await user.type(box('$.note'), '!');
    await user.type(box('$.secret'), '!');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Discard 2 changes?');
    expect(dialog).toHaveTextContent('Nothing has been saved yet.');
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(box('$.note')).toHaveValue('via JFK!');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard' }));
    await screen.findByRole('button', { name: 'Edit' });
    expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"via JFK"');
  });

  it('says why Review changes is off while nothing changed, and Cancel then ends without asking', async () => {
    const user = await startEditing();
    const reviewButton = screen.getByRole('button', { name: 'Review changes' });
    expect(reviewButton).toHaveAttribute('aria-disabled', 'true');
    expect(reviewButton).toHaveAccessibleDescription('Nothing has changed.');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Value of $.note' })).toBeNull();
  });

  it('says the problem of a value when the focus leaves it, not while typing', async () => {
    const user = await startEditing();
    await user.clear(box('$.amount'));
    await user.type(box('$.amount'), 'abc');
    expect(screen.getByRole('alert')).toHaveTextContent('');
    await user.tab();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/^\$\.amount: /));
  });

  it('counts the changes on the second line, steps through them, and keeps the row being typed in under Only changes', async () => {
    const user = await startEditing();
    const line = () => screen.getByRole('group', { name: 'Your changes' });
    expect(line()).toHaveTextContent('No changes yet');
    expect(within(line()).queryByRole('button', { name: 'Only changes' })).toBeNull();
    await user.type(box('$.note'), '!');
    await waitFor(() => expect(line()).toHaveTextContent('1 change'));
    await user.type(box('$.secret'), '!');
    await waitFor(() => expect(line()).toHaveTextContent('2 changes'));
    await user.click(within(line()).getByRole('button', { name: 'Next change' }));
    expect(line()).toHaveTextContent('1 of 2 changes');
    expect(field()).toBe('$.note');
    await user.click(within(line()).getByRole('button', { name: 'Next change' }));
    expect(line()).toHaveTextContent('2 of 2 changes');
    expect(field()).toBe('$.secret');
    await user.click(within(line()).getByRole('button', { name: 'Only changes' }));
    await waitFor(() => expect(item('$.amount')).toBeUndefined());
    // Typed back to the value it had: no change, but the row being typed in stays.
    const input = box('$.note');
    await user.clear(input);
    await user.type(input, 'via JFK');
    await waitFor(() => expect(line()).toHaveTextContent('1 change'));
    expect(box('$.note')).toBe(input);
    expect(input).toHaveFocus();
    // Not in the JSON view.
    await user.click(screen.getByRole('radio', { name: 'JSON' }).closest('label')!);
    await screen.findByRole('textbox', { name: 'JSON of the entity' });
    expect(screen.queryByRole('group', { name: 'Your changes' })).toBeNull();
  });

  it('goes back to the tree when the address leads to the JSON view while a value has a problem', async () => {
    const user = await startEditing();
    await user.clear(box('$.amount'));
    await user.type(box('$.amount'), 'abc');
    seen.go!(`${BASE}&view=json`);
    await waitFor(() => expect(new URLSearchParams(seen.location!.search).get('view')).toBeNull());
    expect(box('$.amount')).toHaveValue('abc');
    expect(screen.getByRole('button', { name: 'Fix 1 value first' })).toBeInTheDocument();
  });

  it('keeps the row being edited under Only matches when it stops matching', async () => {
    const user = await startEditing();
    await user.type(search(), 'JFK');
    await user.click(await screen.findByRole('button', { name: 'Only matches' }));
    await waitFor(() => expect(item('$.secret')).toBeUndefined());
    const input = box('$.note');
    await user.click(input);
    await user.clear(input);
    await user.type(input, 'via LHR');
    expect(box('$.note')).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue('via LHR');
  });

  it('offers the row actions in the side panel while editing', async () => {
    const user = await startEditing();
    await user.click(within(item('$.note')!).getByTestId('name'));
    const panel = screen.getByRole('complementary', { name: 'Selected field' });
    await user.click(within(panel).getByRole('button', { name: 'Set to null' }));
    expect(box('$.note')).toHaveAttribute('placeholder', 'null');
    await user.click(within(panel).getByRole('button', { name: 'Undo' }));
    expect(box('$.note')).toHaveValue('via JFK');
  });
});

describe('EntityPage editing as JSON', () => {
  const editButton = () => screen.getByRole('button', { name: 'Edit' });
  const jsonBox = () => screen.getByRole('textbox', { name: 'JSON of the entity' });
  const treeRadio = () => screen.getByRole('radio', { name: 'Tree' });
  const jsonRadio = () => screen.getByRole('radio', { name: 'JSON' });
  const reviewButton = () => screen.getByRole('button', { name: /^(Review changes|Fix \d+ values? first)$/ });
  const textOf = () => EditorView.findFromDOM(jsonBox().closest('.cm-editor') as HTMLElement)!.state.doc.toString();
  /** Types into the editor as a user would: the whole text is replaced. */
  const setText = (text: string) => {
    const view = EditorView.findFromDOM(jsonBox().closest('.cm-editor') as HTMLElement)!;
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }));
  };

  async function editAsJson() {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await screen.findByRole('button', { name: 'Cancel' });
    await user.click(jsonRadio().closest('label')!);
    await screen.findByRole('textbox', { name: 'JSON of the entity' });
    return user;
  }

  it('makes the JSON view an editor while editing, and turns search off with its reason', async () => {
    await editAsJson();
    expect(jsonBox()).toHaveAttribute('aria-readonly', 'false');
    expect(textOf()).toContain('"amount": 12345678901234567890');
    expect(search()).toBeDisabled();
    expect(search()).toHaveAttribute('placeholder', 'Search works in the tree while you edit');
  });

  it('says next to the search box why search is off when the box holds text', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.type(search(), 'JFK');
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await screen.findByRole('button', { name: 'Cancel' });
    await user.click(jsonRadio().closest('label')!);
    await screen.findByRole('textbox', { name: 'JSON of the entity' });
    expect(search()).toBeDisabled();
    expect(screen.getByText('Search works in the tree while you edit')).toBeVisible();
  });

  it('switches views while editing as JSON, keeping the edits of both', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await user.type(await screen.findByRole('textbox', { name: 'Value of $.note' }), '!');
    await user.click(jsonRadio().closest('label')!);
    await screen.findByRole('textbox', { name: 'JSON of the entity' });
    expect(textOf()).toContain('"note": "via JFK!"');
    setText(textOf().replace('"secret": "private-note-value"', '"secret": "x"'));
    await waitFor(() => expect(treeRadio()).not.toHaveAttribute('aria-disabled'));
    await user.click(treeRadio().closest('label')!);
    await loaded();
    expect(screen.getByRole('textbox', { name: 'Value of $.note' })).toHaveValue('via JFK!');
    expect(screen.getByRole('textbox', { name: 'Value of $.secret' })).toHaveValue('x');
  });

  it('takes valid text over when the address leads back to the tree', async () => {
    await editAsJson();
    setText(textOf().replace('"note": "via JFK"', '"note": "back"'));
    seen.go!(BASE);
    await loaded();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Value of $.note' })).toHaveValue('back');
  });

  it('keeps the JSON view read-only outside editing', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(jsonRadio().closest('label')!);
    expect(await screen.findByRole('textbox', { name: 'JSON of the entity' })).toHaveAttribute('aria-readonly', 'true');
    expect(search()).not.toBeDisabled();
  });

  it('reports invalid text with its line, keeps the text, and holds Tree and Review off', async () => {
    const user = await editAsJson();
    setText('{"amount": 1,\n"note": "x"\n"secret": "y"}');
    const message = await screen.findByText(/^Line 3: Unexpected/);
    expect(message).toHaveTextContent('Check for a missing comma, quote or bracket just before it.');
    expect(treeRadio()).toHaveAttribute('aria-disabled', 'true');
    expect(treeRadio()).toHaveAccessibleDescription('Fix the JSON first (line 3).');
    expect(reviewButton()).toHaveAttribute('aria-disabled', 'true');
    expect(reviewButton()).toHaveAccessibleDescription('Fix the JSON first (line 3).');
    await user.click(reviewButton());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(textOf()).toBe('{"amount": 1,\n"note": "x"\n"secret": "y"}');
    expect(jsonBox()).toBeInTheDocument();
  });

  it('reports a top level that is not an object', async () => {
    await editAsJson();
    setText('[1, 2]');
    expect(await screen.findByText('Line 1: An entity is a JSON object.')).toBeInTheDocument();
  });

  it('shows an element added as JSON in the tree as added, with every digit kept', async () => {
    const user = await editAsJson();
    const next = textOf().replace(
      '"to": "SFO"\n    }\n  ]',
      '"to": "SFO"\n    },\n    {"from": "SFO", "to": "NRT"}\n  ]',
    );
    expect(next).not.toBe(textOf());
    setText(next);
    await waitFor(() => expect(treeRadio()).not.toHaveAttribute('aria-disabled'));
    expect(screen.queryByText(/^Line \d+:/)).toBeNull();
    await user.click(treeRadio().closest('label')!);
    await loaded();
    await user.click(within(item('$.legs')!).getByTestId('name'));
    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(item('$.legs[2]')).toBeDefined());
    expect(item('$.legs[2]')).toHaveTextContent('was not set');
    expect(screen.getByRole('textbox', { name: 'Value of $.amount' })).toHaveValue('12345678901234567890');
    expect(screen.getByRole('button', { name: 'Review changes' })).not.toHaveAttribute('aria-disabled');
  });

  it('keeps the text while the views switch, and takes it over on Review changes', async () => {
    const user = await editAsJson();
    setText('{"amount": 7, "note": "via JFK"}');
    await waitFor(() => expect(treeRadio()).not.toHaveAttribute('aria-disabled'));
    await user.click(screen.getByRole('button', { name: 'Review changes' }));
    const review = await screen.findByRole('dialog', { name: '4 changes to save' });
    await user.click(within(review).getByRole('button', { name: 'Back to editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(treeRadio().closest('label')!);
    await loaded();
    expect(screen.getByRole('textbox', { name: 'Value of $.amount' })).toHaveValue('7');
    expect(item('$.customer')).toBeDefined();
  });

  it('asks "Discard your changes?" when only the JSON text is changed', async () => {
    const user = await editAsJson();
    setText('{"amount": 7}');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Discard your changes?');
  });

  it('does not enter the JSON view while a typed value has a problem, and says why', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    const input = await screen.findByRole('textbox', { name: 'Value of $.amount' });
    await user.clear(input);
    await user.type(input, 'abc');
    expect(jsonRadio()).toHaveAttribute('aria-disabled', 'true');
    expect(jsonRadio()).toHaveAccessibleDescription('Fix 1 value first');
    // A mouse gets the reason as a title.
    expect(screen.getByTitle('Fix 1 value first')).toBeInTheDocument();
    await user.click(jsonRadio().closest('label')!);
    expect(screen.queryByRole('textbox', { name: 'JSON of the entity' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Value of $.amount' })).toHaveFocus());
    expect(screen.getByRole('textbox', { name: 'Value of $.amount' })).toHaveValue('abc');
  });

  it('keeps the message quiet while typing, announces a failed attempt, and links it to the editor', async () => {
    const user = await editAsJson();
    setText('{"a": 1,\n"a": 2}');
    const message = await screen.findByText('Line 2: a is there twice in this object');
    expect(screen.getByRole('alert')).toHaveTextContent('');
    expect(jsonBox()).toHaveAttribute('aria-invalid', 'true');
    expect(jsonBox().getAttribute('aria-describedby')).toBe(message.closest('[id]')!.id);
    await user.click(treeRadio().closest('label')!);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Line 2: a is there twice in this object'));
    expect(jsonBox()).toHaveFocus();
    // The same failure again is said again: the region is emptied first.
    await user.click(treeRadio().closest('label')!);
    expect(screen.getByRole('alert')).toHaveTextContent('');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Line 2: a is there twice in this object'));
  });

  it('moves the focus to the error when Review changes is pressed with invalid text', async () => {
    const user = await editAsJson();
    setText('[1');
    await screen.findByText(/^Line 1:/);
    await user.click(screen.getByRole('button', { name: 'Review changes' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/^Line 1:/));
    expect(jsonBox()).toHaveFocus();
  });

  it('gives the side panel no edit actions while the JSON editor is shown', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await screen.findByRole('button', { name: 'Cancel' });
    await user.click(within(item('$.note')!).getByTestId('name'));
    const panel = screen.getByRole('complementary', { name: 'Selected field' });
    expect(within(panel).getByRole('button', { name: 'Set to null' })).toBeInTheDocument();
    await user.click(jsonRadio().closest('label')!);
    await screen.findByRole('textbox', { name: 'JSON of the entity' });
    expect(within(panel).queryByRole('button', { name: 'Set to null' })).toBeNull();
    expect(panel).toHaveTextContent('Edit this in the JSON, or go back to the tree.');
  });

  it('never overwrites tree edits from the Back path: invalid text asks before it is dropped', async () => {
    const user = await editAsJson();
    setText('{"amount": ');
    await screen.findByText(/^Line 1:/);
    seen.go!(BASE);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Discard your changes?');
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    await screen.findByRole('textbox', { name: 'JSON of the entity' });
    expect(textOf()).toBe('{"amount": ');
    seen.go!(BASE);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard' }));
    await loaded();
    expect(screen.getByRole('textbox', { name: 'Value of $.amount' })).toHaveValue('12345678901234567890');
  });
});

describe('EntityPage review', () => {
  const editButton = () => screen.getByRole('button', { name: 'Edit' });
  const box = (id: string) => screen.getByRole('textbox', { name: `Value of ${id}` });
  const params = () => new URLSearchParams(seen.location!.search);
  const T3 = '2026-12-03T08:00:00Z';

  async function reviewNote() {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await user.type(await screen.findByRole('textbox', { name: 'Value of $.note' }), '!');
    await user.click(screen.getByRole('button', { name: 'Review changes' }));
    const dialog = await screen.findByRole('dialog', { name: '1 change to save' });
    await within(dialog).findByText('The data fits the model.');
    return { user, dialog };
  }

  /** After the save, cyoda-go has version 3. */
  function third(text: string, user = 'ada') {
    gateway.loadChanges.mockResolvedValue([change('c', 'UPDATE', T3, user), change('b', 'UPDATE', T2), change('a', 'CREATE', T1)]);
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === 'a') return envelope('a', OLDER, 'NEW');
      if (o?.transactionId === 'b') return envelope('b', LATEST);
      return envelope('c', text);
    });
  }

  it('is a dialog: nothing behind it can be edited or read, and Back to editing returns the focus to Review changes', async () => {
    const { user, dialog } = await reviewNote();
    expect(within(dialog).getByRole('list', { name: 'Changes' })).toHaveTextContent('"via JFK" → now "via JFK!"');
    // All the screen around the page goes with it: the dialog is outside, in a child of the body of its own.
    const behind = document.querySelector('.entity-page')!.closest('body > *')!;
    expect(behind).toHaveAttribute('inert');
    expect(behind.contains(dialog)).toBe(false);
    expect(dialog.closest('[inert]')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Back to editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(behind).not.toHaveAttribute('inert');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Review changes' })).toHaveFocus());
    expect(box('$.note')).toHaveValue('via JFK!');
  });

  it('keeps the JSON editor read-only while the review is open', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await screen.findByRole('button', { name: 'Cancel' });
    await user.click(screen.getByRole('radio', { name: 'JSON' }).closest('label')!);
    const json = await screen.findByRole('textbox', { name: 'JSON of the entity' });
    const view = EditorView.findFromDOM(json.closest('.cm-editor') as HTMLElement)!;
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '{"amount": 7}' } }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Review changes' })).not.toHaveAttribute('aria-disabled'));
    await user.click(screen.getByRole('button', { name: 'Review changes' }));
    await screen.findByRole('dialog');
    expect(screen.getByRole('textbox', { name: 'JSON of the entity' })).toHaveAttribute('aria-readonly', 'true');
  });

  it('keeps what could not be placed on their version in view while editing, until the edit ends', async () => {
    gateway.save.mockRejectedValue({ isAxiosError: true, response: { status: 412, data: { properties: { errorCode: 'ENTITY_MODIFIED' } } } });
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await screen.findByRole('button', { name: 'Cancel' });
    await user.click(screen.getByRole('radio', { name: 'JSON' }).closest('label')!);
    const json = await screen.findByRole('textbox', { name: 'JSON of the entity' });
    const view = EditorView.findFromDOM(json.closest('.cm-editor') as HTMLElement)!;
    const mine = view.state.doc.toString().replace('"m": "x"', '"m": "x!"');
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: mine } }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Review changes' })).not.toHaveAttribute('aria-disabled'));
    await user.click(screen.getByRole('button', { name: 'Review changes' }));
    const dialog = await screen.findByRole('dialog', { name: '1 change to save' });
    await within(dialog).findByText('The data fits the model.');
    // bob put a leg in front: a position in that list now names another element.
    third(LATEST.replace('"legs":[', '"legs":[{"from":"AMS","to":"LHR"},'), 'bob');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Review against version 3' }));
    await waitFor(() => expect(dialog).toHaveAccessibleName('Nothing to save yet'));
    await user.click(within(dialog).getByRole('button', { name: 'Back to editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const redo = screen.getByRole('region', { name: 'Redo this change' });
    expect(redo).toHaveTextContent('$.legs[0].m');
    expect(redo).toHaveTextContent('"x!"');
    expect(screen.getByRole('button', { name: 'Review changes' })).not.toHaveAttribute('aria-disabled');
    // Leaving with only a change to redo asks too.
    await user.click(screen.getByRole('link', { name: 'Back to entities' }));
    const leave = await screen.findByRole('dialog');
    expect(leave).toHaveTextContent('Discard 1 change?');
    await user.click(within(leave).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(within(redo).getByRole('button', { name: '$.legs[0].m' }));
    expect(params().get('field')).toBe('$.legs[0].m');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    const ask = await screen.findByRole('dialog');
    expect(ask).toHaveTextContent('Discard 1 change?');
    await user.click(within(ask).getByRole('button', { name: 'Discard' }));
    await screen.findByRole('button', { name: 'Edit' });
    expect(screen.queryByRole('region', { name: 'Redo this change' })).toBeNull();
  });

  const STALE = { isAxiosError: true, response: { status: 412, data: { properties: { errorCode: 'ENTITY_MODIFIED' } } } };

  it('leaves nothing inert when the review cannot be shown', async () => {
    await reviewNote();
    const behind = document.querySelector('.entity-page')!.closest('body > *')!;
    expect(behind).toHaveAttribute('inert');
    models.loadSimpleView.mockRejectedValue(new Error('gone'));
    await act(() => client.resetQueries({ queryKey: ['entity', 'model', 'shipment', 1] }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(behind).not.toHaveAttribute('inert');
  });

  it('keeps Save off while the newest version loads, so a choice made meanwhile is not lost', async () => {
    gateway.save.mockRejectedValue(STALE);
    const { user, dialog } = await reviewNote();
    third(LATEST.replace('"city":"Leeds"', '"city":"York"'), 'bob');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await within(dialog).findByRole('button', { name: 'Review against version 3' });
    const save = within(dialog).getByRole('button', { name: 'Save' });
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).toHaveAccessibleDescription('Review against version 3 first.');
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const before = gateway.load.getMockImplementation()!;
    gateway.load.mockImplementation(async (id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === undefined) await gate;
      return before(id, o);
    });
    await user.click(within(dialog).getByRole('button', { name: 'Review against version 3' }));
    expect(save).toHaveAttribute('aria-disabled', 'true');
    await user.click(save);
    expect(gateway.save).toHaveBeenCalledTimes(1);
    await act(async () => release());
    await within(dialog).findByText('Your changes are on version 3 now. Check them before you save.');
    // The focus goes to what the rebase says, not to the body.
    await waitFor(() => expect(within(dialog).getByText('Your changes are on version 3 now. Check them before you save.').closest('[tabindex]')).toHaveFocus());
    await within(dialog).findByText('The data fits the model.');
    expect(within(dialog).getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled');
  });

  it('asks nothing and stays while a save is on its way when the address changes', async () => {
    gateway.save.mockImplementation(() => new Promise(() => undefined));
    const { user, dialog } = await reviewNote();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    seen.push!('/elsewhere');
    await waitFor(() => expect(seen.location!.pathname).toBe('/models/shipment/1/entities/e1'));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.queryByText('Discard 1 change?')).toBeNull();
  });

  it('keeps a change that overlaps theirs reachable and counted when every change overlaps', async () => {
    gateway.save.mockRejectedValue(STALE);
    const { user, dialog } = await reviewNote();
    third(LATEST.replace('"note":"via JFK"', '"note":"via AMS"'), 'bob');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Review against version 3' }));
    await waitFor(() => expect(dialog).toHaveAccessibleName('Nothing to save yet'));
    expect(within(dialog).getByRole('radio', { name: 'Theirs: "via AMS"' })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Back to editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Mine is only in the choice: it counts as something to lose, and the choice can be reached again.
    expect(unsavedWork()).toEqual([{ count: 1, json: false, of: 'shipment.1 e1' }]);
    expect(screen.getByRole('button', { name: 'Review changes' })).not.toHaveAttribute('aria-disabled');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Discard 1 change?');
  });

  /** An edit given back after signing in, whose change of $.note overlapped theirs; `data` is what is in the draft. */
  async function overlapped(data: string) {
    const note = { kind: 'changed' as const, path: ['note'], before: 'via JFK', after: 'via JFK!' };
    storeDraft({
      entityId: 'e1', person: PERSON, base: parseExact(LATEST) as Json, transactionId: 'b', data: parseExact(data) as Json,
      inputs: [], overlapping: [note], unplaced: [],
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Your unsaved changes are back.');
    await screen.findByRole('button', { name: 'Cancel' });
    return user;
  }

  it('asks before anything ends an edit whose only change overlapped theirs, and keeps it', async () => {
    const user = await overlapped(LATEST);
    expect(unsavedWork()).toEqual([{ count: 1, json: false, of: 'shipment.1 e1' }]);
    expect(asksOnUnload()).toBe(true);
    await user.click(screen.getByRole('link', { name: 'Back to entities' }));
    const ask = await screen.findByRole('dialog');
    expect(ask).toHaveTextContent('Discard 1 change?');
    await user.click(within(ask).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Review changes' }));
    const review = await screen.findByRole('dialog', { name: 'Nothing to save yet' });
    expect(within(review).getByRole('radio', { name: 'Mine: "via JFK!"' })).toBeInTheDocument();
    await user.click(within(review).getByRole('button', { name: 'Back to editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // The session ends: the overlapping change is kept with the edit.
    sessionEnds();
    const kept = parseExact(sessionStorage.getItem(ENTITY_DRAFT_KEY)!) as { overlapping: { path: string[] }[] };
    expect(kept.overlapping).toEqual([expect.objectContaining({ path: ['note'] })]);
  });

  it('counts the overlapping change with the others, once, whichever value is chosen', async () => {
    const user = await overlapped(LATEST.replace(`"secret":"${SECRET}"`, '"secret":"x"'));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    let ask = await screen.findByRole('dialog');
    expect(ask).toHaveTextContent('Discard 2 changes?');
    await user.click(within(ask).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Review changes' }));
    const review = await screen.findByRole('dialog', { name: '1 change to save' });
    await user.click(within(review).getByRole('radio', { name: 'Mine: "via JFK!"' }));
    await waitFor(() => expect(review).toHaveAccessibleName('2 changes to save'));
    await user.click(within(review).getByRole('button', { name: 'Back to editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    ask = await screen.findByRole('dialog');
    expect(ask).toHaveTextContent('Discard 2 changes?');
  });
});

describe('EntityPage leaving', () => {
  const editButton = () => screen.getByRole('button', { name: 'Edit' });
  const box = (id: string) => screen.getByRole('textbox', { name: `Value of ${id}` });
  const stored = () => sessionStorage.getItem(ENTITY_DRAFT_KEY);
  const BACK = 'Your unsaved changes are back.';
  const T3 = '2026-12-03T08:00:00Z';
  const stale = { isAxiosError: true, response: { status: 412, data: { properties: { errorCode: 'ENTITY_MODIFIED' } } } };


  async function edit(person = PERSON) {
    const user = userEvent.setup();
    const page = renderPage(BASE, person);
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await screen.findByRole('button', { name: 'Cancel' });
    return { user, page };
  }

  /** Edits two fields, one of them invalid, then the session ends and the page is gone. */
  async function leftBySessionEnd() {
    const { user, page } = await edit();
    await user.type(box('$.note'), '!');
    await user.clear(box('$.amount'));
    await user.type(box('$.amount'), 'abc');
    sessionEnds();
    page.unmount();
  }

  /** Meanwhile bob saved version 3. */
  function bobSaved() {
    gateway.loadChanges.mockResolvedValue([change('c', 'UPDATE', T3, 'bob'), change('b', 'UPDATE', T2), change('a', 'CREATE', T1)]);
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === 'a') return envelope('a', OLDER, 'NEW');
      if (o?.transactionId === 'b') return envelope('b', LATEST);
      return envelope('c', LATEST.replace('"city":"Leeds"', '"city":"York"'));
    });
  }

  it('asks before a link leads away, and only when there is something to lose', async () => {
    const { user, page } = await edit();
    await user.click(screen.getByRole('link', { name: 'Back to entities' }));
    expect(await screen.findByText('somewhere else')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    page.unmount();

    renderPage();
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await user.type(await screen.findByRole('textbox', { name: 'Value of $.note' }), '!');
    await user.click(screen.getByRole('link', { name: 'Back to entities' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Discard 1 change?');
    expect(dialog).toHaveTextContent('Nothing has been saved yet.');
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen.location!.pathname).toBe('/models/shipment/1/entities/e1');
    expect(box('$.note')).toHaveValue('via JFK!');

    await user.click(screen.getByRole('link', { name: 'Back to entities' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByText('somewhere else')).toBeInTheDocument();
    expect(seen.location!.pathname).toBe('/models/shipment/1/entities');
    expect(stored()).toBeNull();
  });

  it.each([
    ['another entity', '/entities/e2'],
    ['a view of the model', '/models/shipment/1/workflows'],
    ['the start page', '/models'],
    ['another version of this entity', '/entities/e1?v=a'],
  ])('asks before an address leads to %s', async (_, url) => {
    const { user } = await edit();
    await user.type(box('$.note'), '!');
    seen.push!(url);
    expect(await screen.findByRole('dialog')).toHaveTextContent('Discard 1 change?');
    expect(seen.location!.pathname).toBe('/models/shipment/1/entities/e1');
    expect(box('$.note')).toHaveValue('via JFK!');
  });

  it('does not ask when an address leads to this entity, and keeps the edit when that is corrected', async () => {
    const { user } = await edit();
    await user.type(box('$.note'), '!');
    seen.push!('/entities/e1');
    await waitFor(() => expect(href()).toBe('/models/shipment/1/entities/e1'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(box('$.note')).toHaveValue('via JFK!');
  });

  it('asks before leaving with only a value that has a problem', async () => {
    const { user } = await edit();
    await user.clear(box('$.amount'));
    await user.type(box('$.amount'), 'abc');
    await user.click(screen.getByRole('link', { name: 'Back to entities' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Discard 1 change?');
  });

  it('asks before leaving with only JSON text', async () => {
    const { user } = await edit();
    await user.click(screen.getByRole('radio', { name: 'JSON' }).closest('label')!);
    const json = await screen.findByRole('textbox', { name: 'JSON of the entity' });
    const view = EditorView.findFromDOM(json.closest('.cm-editor') as HTMLElement)!;
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '{"amount": ' } }));
    await screen.findByText(/^Line 1:/);
    await user.click(screen.getByRole('link', { name: 'Back to entities' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Discard your changes?');
  });

  it('asks before Back leads to another version, and ends the edit when told to discard', async () => {
    const user = userEvent.setup();
    renderPage(`${BASE}&v=a`);
    await user.click(await screen.findByRole('button', { name: 'Back to the latest' }));
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"via JFK"'));
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await user.type(await screen.findByRole('textbox', { name: 'Value of $.note' }), '!');

    seen.back!();
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Discard 1 change?');
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(new URLSearchParams(seen.location!.search).get('v')).toBeNull();
    expect(box('$.note')).toHaveValue('via JFK!');

    seen.back!();
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(new URLSearchParams(seen.location!.search).get('v')).toBe('a'));
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"old"'));
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('asks before a reload or closing the tab, and tells a logout what it would discard, only when there is something to lose', async () => {
    const { user } = await edit();
    expect(asksOnUnload()).toBe(false);
    expect(unsavedWork()).toEqual([]);
    await user.type(box('$.note'), '!');
    expect(asksOnUnload()).toBe(true);
    expect(unsavedWork()).toEqual([{ count: 1, json: false, of: 'shipment.1 e1' }]);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard' }));
    await screen.findByRole('button', { name: 'Edit' });
    expect(asksOnUnload()).toBe(false);
    expect(unsavedWork()).toEqual([]);
  });

  it('keeps the edit in this tab when the session ends, and does not ask', async () => {
    const { user } = await edit();
    await user.type(box('$.note'), '!');
    sessionEnds();
    expect(asksOnUnload()).toBe(false);
    const kept = parseExact(stored()!) as { entityId: string; transactionId: string; person: string };
    expect(kept).toMatchObject({ entityId: 'e1', transactionId: 'b', person: PERSON });
    // Every digit.
    expect(stored()).toContain('12345678901234567890');
  });

  it('keeps the edit when the page goes away without anybody choosing to discard it', async () => {
    const { user, page } = await edit();
    await user.type(box('$.note'), '!');
    page.unmount();
    expect(parseExact(stored()!)).toMatchObject({ entityId: 'e1', person: PERSON });
  });

  it('gives the changes back after signing in again, invalid input too; saving then finds the newer version', async () => {
    await leftBySessionEnd();
    bobSaved();
    gateway.save.mockRejectedValue(stale);
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText(BACK)).toBeInTheDocument();
    await waitFor(() => expect(box('$.note')).toHaveValue('via JFK!'));
    expect(box('$.amount')).toHaveValue('abc');
    // The edit goes on on version 2: the header does not claim the latest.
    await waitFor(() => expect(screen.getByText('Editing version 2; a newer version exists.')).toBeInTheDocument());
    expect(screen.queryByText('Editing the latest version')).toBeNull();
    expect(screen.getByRole('button', { name: 'Fix 1 value first' })).toBeInTheDocument();
    expect(stored()).toBeNull();

    await user.clear(box('$.amount'));
    await user.type(box('$.amount'), '7');
    await user.click(screen.getByRole('button', { name: 'Review changes' }));
    const dialog = await screen.findByRole('dialog', { name: '2 changes to save' });
    await within(dialog).findByText('The data fits the model.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText(/^bob saved version 3 at .*, after you opened this one\. Your changes are kept\./)).toBeInTheDocument();
    expect(gateway.save).toHaveBeenCalledWith('e1', expect.objectContaining({ note: 'via JFK!' }), 'b', undefined);
  });

  it("deletes another person's draft unseen, whatever entity it is of", async () => {
    storeDraft({ entityId: 'e9', person: PERSON, base: {}, data: { note: 'mine' }, inputs: [], overlapping: [], unplaced: [] });
    renderPage(BASE, 'person-2');
    await loaded();
    await waitFor(() => expect(stored()).toBeNull());
  });

  it("keeps the person's own draft of another entity for that entity", async () => {
    storeDraft({ entityId: 'e9', person: PERSON, base: {}, data: { note: 'mine' }, inputs: [], overlapping: [], unplaced: [] });
    renderPage();
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    expect(parseExact(stored()!)).toMatchObject({ entityId: 'e9' });
  });

  it('gives another person no draft, and deletes it', async () => {
    await leftBySessionEnd();
    renderPage(BASE, 'person-2');
    await loaded();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    expect(screen.queryByText(BACK)).toBeNull();
    expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"via JFK"');
    expect(stored()).toBeNull();
  });

  it('keeps nothing once Cancel discarded the changes given back', async () => {
    await leftBySessionEnd();
    const user = userEvent.setup();
    const page = renderPage();
    await screen.findByText(BACK);
    // Kept again meanwhile, as a session end does: Cancel deletes it.
    storeDraft({ entityId: 'e1', person: PERSON, base: {}, data: { note: 'kept' }, inputs: [], overlapping: [], unplaced: [] });
    expect(stored()).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Discard 2 changes?');
    await user.click(within(dialog).getByRole('button', { name: 'Discard' }));
    await screen.findByRole('button', { name: 'Edit' });
    expect(screen.queryByText(BACK)).toBeNull();
    expect(stored()).toBeNull();
    page.unmount();
    expect(stored()).toBeNull();
  });

  it('keeps nothing once the changes given back are saved, and shows the new version compared with the one before', async () => {
    const { user, page } = await edit();
    await user.type(box('$.note'), '!');
    sessionEnds();
    page.unmount();
    gateway.save.mockResolvedValue({ transactionId: 'c' });
    const again = renderPage();
    await screen.findByText(BACK);
    // Kept again meanwhile, as a session end does: saving deletes it.
    storeDraft({ entityId: 'e1', person: PERSON, base: {}, data: { note: 'kept' }, inputs: [], overlapping: [], unplaced: [] });
    expect(stored()).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Review changes' }));
    const dialog = await screen.findByRole('dialog', { name: '1 change to save' });
    await within(dialog).findByText('The data fits the model.');
    // After the save, cyoda-go has version 3.
    gateway.loadChanges.mockResolvedValue([change('c', 'UPDATE', T3), change('b', 'UPDATE', T2), change('a', 'CREATE', T1)]);
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === 'a') return envelope('a', OLDER, 'NEW');
      if (o?.transactionId === 'b') return envelope('b', LATEST);
      return envelope('c', LATEST.replace('"note":"via JFK"', '"note":"via JFK!"'));
    });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await screen.findByRole('button', { name: 'Edit' });
    expect(stored()).toBeNull();
    // The address: the latest version, compared with the one the edit started from.
    await waitFor(() => expect(new URLSearchParams(seen.location!.search).get('with')).toBe('b'));
    expect(new URLSearchParams(seen.location!.search).get('v')).toBeNull();
    again.unmount();
    expect(stored()).toBeNull();
  });
});

describe('EntityPage workflow', () => {
  const T3 = '2026-12-03T08:00:00Z';

  it('fires a transition with the data as loaded, then shows the new version compared with the one before', async () => {
    gateway.loadTransitionNames.mockResolvedValue(['Cancel']);
    workflows.read.mockResolvedValue([
      { version: '1.0', name: 'wf', initialState: 'NEW', active: true, states: { SENT: { transitions: [{ name: 'Cancel', next: 'CANCELLED', manual: true }] } } },
    ]);
    gateway.save.mockResolvedValue({ transactionId: 'c' });
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await waitFor(() => expect(transitions()).not.toHaveAttribute('aria-disabled'));
    await user.click(transitions());
    await user.click(await screen.findByRole('menuitem', { name: 'Cancel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fire Cancel?' });
    expect(dialog).toHaveTextContent('Cancel leads from SENT to CANCELLED.');
    gateway.loadChanges.mockResolvedValue([change('c', 'UPDATE', T3), change('b', 'UPDATE', T2), change('a', 'CREATE', T1)]);
    gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
      if (o?.transactionId === 'a') return envelope('a', OLDER, 'NEW');
      if (o?.transactionId === 'b') return envelope('b', LATEST);
      return envelope('c', LATEST, 'CANCELLED');
    });
    await user.click(within(dialog).getByRole('button', { name: 'Fire Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(gateway.save).toHaveBeenCalledWith('e1', expect.objectContaining({ note: 'via JFK' }), 'b', 'Cancel');
    expect(String(gateway.save.mock.calls[0][1].amount)).toBe('12345678901234567890');
    await waitFor(() => expect(screen.getAllByRole('status')[0]).toHaveTextContent('Saved as version 3.'));
    await waitFor(() => expect(new URLSearchParams(seen.location!.search).get('with')).toBe('b'));
  });
});

describe('EntityPage finding entities', () => {
  const tray = () => screen.queryByRole('region', { name: 'Find entities' });
  const box = (id: string) => within(item(id)!).getByRole('checkbox', { name: `Use ${id} to find entities`, hidden: true });
  const tick = (id: string) => fireEvent.click(box(id));

  it('ticks a value, counts the matches, and keeps the pick when another version is shown', async () => {
    renderPage();
    await loaded();
    expect(tray()).toBeNull();
    tick('$.note');
    expect(within(tray()!).getByText('$.note = "via JFK"')).toBeInTheDocument();
    await within(tray()!).findByText('3 entities match');
    expect(stats.countMatching).toHaveBeenCalledWith({ entityName: 'shipment', modelVersion: 1 }, expect.objectContaining({ type: 'group' }));
    seen.push(`${BASE}&v=a`);
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"old"'));
    expect(within(tray()!).getByText('$.note = "via JFK"')).toBeInTheDocument();
    expect(within(tray()!).getByText('from version 2')).toBeInTheDocument();
    expect(box('$.note')).toBeChecked();
  });

  it('ticks the selected row with Space, and from the side panel', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    await user.click(within(item('$.note')!).getByTestId('value'));
    expect(screen.getByRole('tree')).toHaveFocus();
    await user.keyboard(' ');
    expect(within(tray()!).getByText('$.note = "via JFK"')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to the search' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Remove from the search' }));
    expect(tray()).toBeNull();
    expect(box('$.note')).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Add to the search' }));
    expect(within(tray()!).getByText('$.note = "via JFK"')).toBeInTheDocument();
    expect(box('$.note')).toBeChecked();
    expect(screen.getByRole('button', { name: 'Remove from the search' })).toHaveFocus();
  });

  it('keeps room for the tray when the page scrolls something into view, while the tray is there', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    expect(document.documentElement.style.scrollPaddingBottom).toBe('');
    tick('$.note');
    await waitFor(() => expect(document.documentElement.style.scrollPaddingBottom).toMatch(/^[1-9]\d*px$/));
    await user.click(within(tray()!).getByRole('button', { name: 'Clear' }));
    expect(tray()).toBeNull();
    expect(document.documentElement.style.scrollPaddingBottom).toBe('');
  });

  it('closes the tray when the last pick is removed, and puts the focus on the tree', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    tick('$.note');
    await user.click(within(tray()!).getByRole('button', { name: 'Remove $.note = "via JFK"' }));
    expect(tray()).toBeNull();
    expect(screen.getByRole('tree')).toHaveFocus();
    expect(box('$.note')).not.toBeChecked();
  });

  it('shows them in the list of entities, with the conditions in the tab and not in the address', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    tick('$.amount');
    await user.click(within(tray()!).getByRole('button', { name: 'and state = SENT' }));
    await user.click(within(tray()!).getByRole('button', { name: 'Show them' }));
    await screen.findByText('somewhere else');
    expect(seen.location!.pathname).toBe('/models/shipment/1/entities');
    expect(seen.location!.search).toBe('');
    // The browser keeps history state as a structured clone: on reload and Back/Forward that is what is read.
    const request = readFindRequest(structuredClone(seen.location!.state))!;
    expect(request.modelRef).toEqual({ entityName: 'shipment', modelVersion: 1 });
    expect(request.conditions.map((c) => c.text)).toEqual(['$.amount = 12345678901234567890', 'state = SENT']);
    expect(JSON.stringify(request.conditions[0].condition)).toContain('"value":12345678901234567890');
    expect(request.columns).toEqual(['$.amount']);
  });

  it('ticks no number where the browser cannot keep its digits, and says why', async () => {
    browser.keeps = false;
    const user = userEvent.setup();
    renderPage();
    await loaded();
    expect(box('$.amount')).toBeDisabled();
    await user.click(within(item('$.amount')!).getByTestId('value'));
    await user.keyboard(' ');
    expect(tray()).toBeNull();
    const find = screen.getByRole('button', { name: 'Add to the search' });
    expect(find).toHaveAccessibleDescription('This browser cannot keep every digit of a number, so numbers cannot be used to find entities.');
    tick('$.note');
    expect(within(tray()!).getByText('$.note = "via JFK"')).toBeInTheDocument();
  });

  it('keeps the boxes, off, and no tray while editing, and keeps the picks for after', async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    tick('$.note');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).not.toHaveAttribute('aria-disabled'));
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByRole('button', { name: 'Cancel' });
    expect(tray()).toBeNull();
    expect(box('$.note')).toBeDisabled();
    expect(box('$.note')).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(within(tray()!).getByText('$.note = "via JFK"')).toBeInTheDocument();
  });

  it('Back from the list brings the picks back, from another version too, and so does a reload', async () => {
    const user = userEvent.setup();
    const view = renderPage();
    await loaded();
    tick('$.amount');
    seen.push(`${BASE}&v=a`);
    await waitFor(() => expect(within(item('$.note')!).getByTestId('value').textContent).toBe('"old"'));
    tick('$.note');
    await user.click(within(tray()!).getByRole('button', { name: 'and state = NEW' }));
    await user.click(within(tray()!).getByRole('button', { name: 'Show them' }));
    await screen.findByText('somewhere else');

    const picksBack = async () => {
      await waitFor(() => expect(tray()).not.toBeNull());
      expect(within(tray()!).getByText('$.amount = 12345678901234567890')).toBeInTheDocument();
      expect(within(tray()!).getByText('from version 2')).toBeInTheDocument();
      expect(within(tray()!).getByText('$.note = "old"')).toBeInTheDocument();
      expect(within(tray()!).getByText('state = NEW')).toBeInTheDocument();
      expect(box('$.note')).toBeChecked();
    };
    seen.back();
    expect(href()).toBe(`${BASE}&v=a`);
    await picksBack();

    // A reload reads the entry as the browser kept it: a structured clone.
    const kept = structuredClone(seen.location!.state);
    const { pathname, search: address } = seen.location!;
    view.unmount();
    renderPage({ pathname, search: address, state: kept });
    await picksBack();
    // The number is sent as it was ticked, every digit.
    await user.click(within(tray()!).getByRole('button', { name: 'Show them' }));
    await screen.findByText('somewhere else');
    const request = readFindRequest(structuredClone(seen.location!.state))!;
    expect(JSON.stringify(request.conditions[0].condition)).toContain('"value":12345678901234567890');
  });

  it('picks in the entry that cannot be read are none', async () => {
    renderPage({ pathname: '/models/shipment/1/entities/e1', search: '', state: { picks: '{"ticked":[{"pick":{"path":"amount"}}]}' } });
    await loaded();
    expect(tray()).toBeNull();
  });

  describe('Back to entities', () => {
    const FROM = { find: '{"modelRef":{"entityName":"shipment","modelVersion":1},"conditions":[],"columns":[]}', page: 3, job: 'j9' };
    const backTo = () => screen.getByRole('link', { name: 'Back to entities' });

    it('takes the search it came from along, also once the view has changed', async () => {
      const user = userEvent.setup();
      renderPage({ pathname: '/models/shipment/1/entities/e1', search: '', state: { from: FROM } });
      await loaded();
      // A field selected by a click is pushed, by a key replaced: the entries keep where the page came from.
      await user.click(within(item('$.note')!).getByTestId('value'));
      expect(field()).toBe('$.note');
      expect(seen.location!.state).toEqual({ from: FROM });
      await user.keyboard('{ArrowDown}');
      expect(field()).not.toBe('$.note');
      expect(seen.location!.state).toEqual({ from: FROM });
      await user.click(backTo());
      await screen.findByText('somewhere else');
      expect(seen.location!.pathname).toBe('/models/shipment/1/entities');
      expect(seen.location!.search).toBe('');
      expect(seen.location!.state).toEqual(FROM);
    });

    it('is the plain list for a page opened directly', async () => {
      const user = userEvent.setup();
      renderPage('/models/shipment/1/entities/e1');
      await loaded();
      await user.click(backTo());
      await screen.findByText('somewhere else');
      expect(seen.location!.state).toBeNull();
    });

    it('still takes it along after Show them and Back', async () => {
      const user = userEvent.setup();
      renderPage({ pathname: '/models/shipment/1/entities/e1', search: '', state: { from: FROM } });
      await loaded();
      tick('$.note');
      await user.click(within(tray()!).getByRole('button', { name: 'Show them' }));
      await screen.findByText('somewhere else');
      seen.back();
      await waitFor(() => expect(tray()).not.toBeNull());
      expect(seen.location!.state).toMatchObject({ from: FROM });
      await user.click(backTo());
      await screen.findByText('somewhere else');
      expect(seen.location!.state).toEqual(FROM);
    });
  });
});
