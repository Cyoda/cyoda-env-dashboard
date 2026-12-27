import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { SESSION_QUERY_KEY } from '../../../auth/session';
import { fakeCodeLayout } from '../../../components/__tests__/codeLayout';
import { allowRouterRequests } from '../../../components/__tests__/dataRouter';
import { Unstyled } from '../../../components/__tests__/unstyled';
import type { Json } from '../lib/json';
import { fakeLayout } from '../tree/testLayout';

vi.mock('../../graph/WorkflowDiagram', () => ({ default: () => <div data-testid="diagram" /> }));
const gateway = { load: vi.fn(), loadChanges: vi.fn(), loadAuditEvents: vi.fn(), save: vi.fn(), loadTransitionNames: vi.fn() };
vi.mock('../../../api/instances', () => ({ getInstancesGateway: () => gateway }));
vi.mock('../../../api/models', () => ({
  loadSimpleView: async () => ({ model: { $: { '.note': 'STRING', '#.part': 'OBJECT' }, '$.part': { '.x': 'STRING' } } }),
  validateData: async () => ({ fits: true, message: '' }),
}));
vi.mock('../../../api/entityStats', () => ({ countMatching: async () => 0 }));
vi.mock('../../../api/workflows/HttpWorkflowGateway', () => ({ readStoredWorkflows: async () => [] }));
vi.mock('../../../api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/workflows')>()),
  getWorkflowGateway: () => ({ loadWorkflow: async () => ({ version: '1.0', name: 'wf', initialState: 'NEW', states: { NEW: {}, SENT: {} } }) }),
}));

import { storeDraft } from '../edit/useDraft';
import { EntityPage } from '../EntityPage';

fakeLayout();
fakeCodeLayout();
allowRouterRequests();

const LATEST = { note: 'new', part: { x: '1' } };
const DATA: Record<string, unknown> = { a: { note: 'old' }, b: LATEST };
const FROM = { find: '{"modelRef":{"entityName":"order","modelVersion":1},"conditions":[],"columns":[]}', page: 3 };
const time = (tx: string) => (tx === 'a' ? '2026-12-01T10:00:00Z' : '2026-12-02T10:00:00Z');

let router: ReturnType<typeof createMemoryRouter>;
const params = () => new URLSearchParams(router.state.location.search);
const back = () => act(async () => router.navigate(-1));

function open(search = '', state?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(SESSION_QUERY_KEY, { environmentName: 't', provider: { displayName: 't' }, person: { id: 'p', displayName: 'P' } });
  router = createMemoryRouter(
    [{ path: '/models/:name/:version/entities/:id', element: <EntityPage entityId="e1" /> }, { path: '*', element: <p>somewhere else</p> }],
    { initialEntries: [{ pathname: '/models/order/1/entities/e1', search, state }] },
  );
  render(<App><QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider></App>, { wrapper: Unstyled });
  return userEvent.setup();
}

const show = (name: 'Data' | 'Workflow') => within(screen.getByRole('radiogroup', { name: 'Show' })).getByRole('radio', { name });
const audit = () => screen.findByRole('region', { name: 'State machine audit' });
const tree = () => screen.findByRole('tree');
const cell = (id: string) => within(screen.getAllByRole('treeitem').find((el) => el.dataset.id === id)!).getByTestId('value');

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  gateway.loadAuditEvents.mockImplementation(async (_id: string, o: { transactionId?: string }) => ({
    items: ['b', 'a'].filter((tx) => o.transactionId === undefined || o.transactionId === tx).map((tx) => ({
      auditEventType: 'StateMachine', eventType: 'WORKFLOW_FOUND', severity: 'INFO', utcTime: time(tx), transactionId: tx, data: { workflowName: 'wf' },
    })),
    hasNext: false,
  }));
  gateway.loadChanges.mockResolvedValue(['b', 'a'].map((tx) => ({ transactionId: tx, timestamp: time(tx), user: 'ada', changeType: tx === 'a' ? 'CREATE' : 'UPDATE' })));
  gateway.load.mockImplementation(async (_id: string, o?: { transactionId?: string }) => {
    const tx = o?.transactionId ?? 'b';
    return { data: DATA[tx], meta: { id: 'e1', transactionId: tx, state: tx === 'a' ? 'NEW' : 'SENT', modelKey: { name: 'order', version: 1 } } };
  });
  gateway.loadTransitionNames.mockResolvedValue([]);
});

describe('Data and Workflow on the page of an entity', () => {
  it('switches between them; the address keeps everything else, and each switch is a step back', async () => {
    const rest = 'other=1&field=%24.note&view=json&v=a';
    open(`?${rest}`, { from: FROM });
    await screen.findByRole('textbox', { name: 'JSON of the entity' });
    expect(show('Data')).toBeChecked();
    fireEvent.click(show('Workflow'));
    expect(await audit()).toBeInTheDocument();
    expect(await screen.findByTestId('diagram')).toBeInTheDocument();
    expect(router.state.location.search).toBe(`?${rest}&show=workflow`);
    expect(router.state.location.state).toEqual({ from: FROM });
    fireEvent.click(show('Data'));
    expect(await screen.findByRole('textbox', { name: 'JSON of the entity' })).toBeInTheDocument();
    expect(router.state.location.search).toBe(`?${rest}`);
    await back();
    expect(params().get('show')).toBe('workflow');
    await back();
    expect(params().get('show')).toBeNull();
  });

  it('has the header, the notices and the timeline in both, and the tools of the data only there', async () => {
    const user = open('?v=a');
    await tree();
    await waitFor(() => expect(cell('$.note').textContent).toBe('"old"'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Use $.note to find entities', hidden: true }));
    expect(screen.getByRole('region', { name: 'Find entities' })).toBeInTheDocument();
    await user.click(show('Workflow').closest('label')!);
    await audit();
    expect(screen.getByRole('button', { name: 'Transitions' })).toBeInTheDocument();
    expect(screen.getByText(/^This is version 1 of 2/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Timeline' })).toBeInTheDocument();
    expect(screen.queryByRole('tree')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy JSON' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Find entities' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Whole entity' })).toBeNull();
    await user.click(show('Data').closest('label')!);
    await tree();
    expect(screen.getByRole('checkbox', { name: 'Use $.note to find entities', hidden: true })).toBeChecked();
  });

  it('hides the audit and shows it again, with the focus on the button for it, and keeps that while the page is open', async () => {
    const user = open('?show=workflow');
    await audit();
    const hide = screen.getByRole('button', { name: 'Hide audit' });
    expect(hide).toHaveAttribute('aria-expanded', 'true');
    await user.click(hide);
    expect(screen.queryByRole('region', { name: 'State machine audit' })).toBeNull();
    expect(await screen.findByTestId('diagram')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show audit' })).toHaveFocus();
    fireEvent.click(show('Data'));
    await tree();
    expect(screen.queryByRole('button', { name: 'Show audit' })).toBeNull();
    // The side panel is another one.
    expect(screen.getByRole('button', { name: 'Hide side panel' })).toBeInTheDocument();
    fireEvent.click(show('Workflow'));
    await user.click(await screen.findByRole('button', { name: 'Show audit' }));
    expect(await audit()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide audit' })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Show audit' })).toBeNull();
  });

  it('has no other way to the workflow', async () => {
    open();
    await tree();
    expect(screen.queryByRole('link', { name: 'Workflow' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Workflow/ })).toBeNull();
  });

  it('leaves the keys of the data alone, and changes the version by [ and ]', async () => {
    const user = open('?show=workflow&field=%24.note');
    await audit();
    await screen.findByRole('heading', { name: 'Version 2' });
    await user.keyboard('/{Escape}');
    expect(params().get('field')).toBe('$.note');
    await user.keyboard('[[');
    expect(params().get('v')).toBe('a');
    expect(await screen.findByRole('heading', { name: 'Version 1' })).toBeInTheDocument();
    await user.keyboard(']');
    expect(params().get('v')).toBeNull();
    expect(params().get('show')).toBe('workflow');
  });

  it('keeps what the data shows, also what another version does not have', async () => {
    open('?show=workflow&alone=%24.part&with=a');
    await screen.findByRole('heading', { name: 'Version 2' });
    fireEvent.keyDown(document.body, { key: '[' });
    await screen.findByRole('heading', { name: 'Version 1' });
    fireEvent.keyDown(document.body, { key: ']' });
    await screen.findByRole('heading', { name: 'Version 2' });
    expect(params().get('alone')).toBe('$.part');
    expect(params().get('with')).toBe('a');
  });

  it('puts the focus on the audit when Back to the latest goes', async () => {
    const user = open('?show=workflow&v=a');
    await user.click(await screen.findByRole('button', { name: 'Back to the latest' }));
    expect(screen.getByRole('heading', { name: 'State machine audit' })).toHaveFocus();
  });

  it('leads back to the search it came from', async () => {
    const user = open('?show=workflow', { from: FROM });
    await audit();
    await user.click(screen.getByRole('link', { name: 'Back to entities' }));
    expect(router.state.location.state).toEqual(FROM);
  });
});

describe('an edit and the Workflow view', () => {
  const editButton = () => screen.getByRole('button', { name: 'Edit' });
  const noted = () => screen.findByRole('textbox', { name: 'Value of $.note' });

  it('is off while editing, with the reason', async () => {
    const user = open();
    await tree();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await user.type(await noted(), '!');
    expect(show('Workflow')).toHaveAttribute('aria-disabled', 'true');
    expect(show('Workflow')).toHaveAccessibleDescription('Finish or cancel the edit first.');
    await user.click(show('Workflow').closest('label')!);
    expect(params().get('show')).toBeNull();
    expect(await noted()).toHaveValue('new!');
  });

  it('goes to Data when Edit is pressed, and to the field', async () => {
    const user = open('?show=workflow&field=%24.note');
    await audit();
    await waitFor(() => expect(editButton()).not.toHaveAttribute('aria-disabled'));
    await user.click(editButton());
    await waitFor(() => expect(params().get('show')).toBeNull());
    const input = await noted();
    await waitFor(() => expect(input).toHaveFocus());

    // Later, the switch keeps the focus: nothing asks for the field again.
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(show('Workflow').closest('label')!);
    await audit();
    await user.click(show('Data').closest('label')!);
    await tree();
    expect(show('Data')).toHaveFocus();
  });

  it('goes to Data for an edit that is given back', async () => {
    storeDraft({
      entityId: 'e1', person: 'p', base: LATEST as Json, transactionId: 'b', data: { ...LATEST, note: 'mine' } as Json, inputs: [], overlapping: [], unplaced: [],
    });
    open('?show=workflow');
    expect(await screen.findByText('Your unsaved changes are back.')).toBeInTheDocument();
    await waitFor(() => expect(params().get('show')).toBeNull());
    expect(await noted()).toHaveValue('mine');
    // Also when the address leads there while editing.
    await act(async () => router.navigate('/models/order/1/entities/e1?show=workflow'));
    await waitFor(() => expect(params().get('show')).toBeNull());
    expect(await noted()).toHaveValue('mine');
  });
});
