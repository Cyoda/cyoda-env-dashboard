import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, type UseQueryResult } from '@tanstack/react-query';
import { Unstyled } from '../../../components/__tests__/unstyled';
import type { AuditEvent, EntityChange } from '../../../api/instances';
import type { WorkflowDiagramProps } from '../../graph/WorkflowDiagram';
import split from '../lib/splitRun.fixture.json';
import { buildVersions, type Version } from '../lib/versions';

const captured: { props?: WorkflowDiagramProps } = {};
vi.mock('../../graph/WorkflowDiagram', () => ({
  default: (props: WorkflowDiagramProps) => {
    captured.props = props;
    return <button onClick={() => props.onStateChosen?.('NEW')}>diagram</button>;
  },
}));
const gateway = { loadAuditEvents: vi.fn() };
vi.mock('../../../api/instances', () => ({ getInstancesGateway: () => gateway }));
const workflows = { loadWorkflow: vi.fn(), listWorkflows: vi.fn() };
vi.mock('../../../api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/workflows')>()),
  getWorkflowGateway: () => workflows,
}));

import { WorkflowView, type WorkflowViewProps } from './WorkflowView';

const T = (second: number) => `2026-01-02T10:00:0${second}Z`;
const ev = (transactionId: string, eventType: string, data: unknown, state?: string, more: Partial<AuditEvent> = {}): AuditEvent => ({
  auditEventType: 'StateMachine', severity: 'INFO', utcTime: T(1), transactionId, eventType, data, state, ...more,
});
// Newest first, as cyoda-go sends them.
const A = [
  ev('a', 'TRANSITION_MAKE', { transition: 'validate', newState: 'OPEN' }, 'NEW'),
  ev('a', 'WORKFLOW_FOUND', { workflowName: 'wf' }),
];
const B = [
  ev('b', 'STATE_MACHINE_FINISH', { state: 'MOVING' }, 'MOVING', { utcTime: T(5) }),
  ev('b', 'TRANSITION_MAKE', { transition: 'notify', newState: 'MOVING' }, 'SHIPPED', { utcTime: T(5), severity: 'ERROR' }),
  ev('b', 'TRANSITION_MAKE', { transition: 'ship', newState: 'SHIPPED' }, 'OPEN', { utcTime: T(5) }),
  ev('b', 'WORKFLOW_FOUND', { workflowName: 'wf' }, undefined, { utcTime: T(5) }),
];
const X = [ev('x', 'TRANSITION_NOT_MATCH_CRITERION', { transition: 'later', reason: 'no' }, 'OPEN', { utcTime: T(3) })];
const byTransaction: Record<string, AuditEvent[]> = { a: A, b: B, x: X };
const VERSIONS: Version[] = [
  { number: 1, transactionId: 'a', time: T(1), kind: 'created', transitions: [], state: 'OPEN' },
  { number: 2, transactionId: 'b', time: T(5), kind: 'saved', transitions: [], state: 'MOVING' },
];
const doc = {
  version: '1.0', name: 'wf', initialState: 'NEW',
  states: Object.fromEntries(['NEW', 'OPEN', 'SHIPPED', 'MOVING'].map((s) => [s, {
    transitions: ['validate', 'ship', 'notify', 'later'].map((name) => ({ name, next: 'OPEN', manual: true })),
  }])),
};

const query = (more: object) =>
  ({ data: undefined, isPending: false, isError: false, isSuccess: false, fetchStatus: 'idle', refetch: vi.fn(), ...more }) as unknown as UseQueryResult<AuditEvent[]>;
const ALL = query({ isSuccess: true, data: [...B, ...X, ...A] });

const base: WorkflowViewProps = {
  entityId: 'e1', modelRef: { entityName: 'order', modelVersion: 1 }, refKnown: true, versions: VERSIONS, shown: 'b', state: 'MOVING',
  deleted: false, events: ALL, cut: false, onOpenVersion: vi.fn(), onCopy: vi.fn(),
};
function show(more: Partial<WorkflowViewProps> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (props: Partial<WorkflowViewProps>) => (
    <QueryClientProvider client={client}><MemoryRouter><WorkflowView {...base} {...props} /></MemoryRouter></QueryClientProvider>
  );
  const view = render(page(more), { wrapper: Unstyled });
  return { again: (props: Partial<WorkflowViewProps>) => view.rerender(page(props)) };
}
const marked = () => Object.entries(captured.props?.overlays ?? {}).filter(([, o]) => o.marked).map(([state, o]) => [state, o.markedLabel]);
const labels = () => Object.fromEntries(Object.entries(captured.props?.overlays ?? {}).filter(([, o]) => o.label).map(([state, o]) => [state, o.label]));
const step = (name: RegExp) => screen.findByRole('button', { name });
const pick = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
const LEFT = 'Where this version left the entity';

beforeEach(() => {
  vi.clearAllMocks();
  delete captured.props;
  gateway.loadAuditEvents.mockImplementation(async (_id: string, o: { transactionId: string }) => ({ items: byTransaction[o.transactionId] ?? [], hasNext: false }));
  workflows.loadWorkflow.mockResolvedValue(doc);
  workflows.listWorkflows.mockResolvedValue([{ name: 'wf', active: true }]);
});

describe('WorkflowView', () => {
  it('draws the path and the state of the version shown, next to its steps', async () => {
    show();
    expect(await step(/ship: OPEN → SHIPPED/)).toBeInTheDocument();
    await waitFor(() => expect(marked()).toEqual([['MOVING', LEFT]]));
    expect(labels()).toEqual({ OPEN: 'start', SHIPPED: '1', MOVING: '2' });
    expect(screen.getByRole('heading', { name: 'Version 2' })).toBeInTheDocument();
  });

  it('moves the mark to the chosen step, and back', async () => {
    show();
    fireEvent.click(await step(/ship: OPEN/));
    await waitFor(() => expect(marked()).toEqual([['SHIPPED', 'The state at the chosen step']]));
    // A step without a state leaves the mark where it was.
    fireEvent.click(await step(/Workflow wf chosen/));
    expect(marked()).toEqual([['MOVING', LEFT]]);
    fireEvent.click(await step(/Workflow wf chosen/));
    expect(marked()).toEqual([['MOVING', LEFT]]);
  });

  it('marks what the events say when the state of the version is not loaded', async () => {
    show({ shown: 'a', state: undefined });
    await waitFor(() => expect(marked()).toEqual([['OPEN', LEFT]]));
  });

  it('says that it is the last state of a deleted entity', async () => {
    show({ deleted: true });
    await waitFor(() => expect(marked()).toEqual([['MOVING', 'The last state of the deleted entity']]));
  });

  it('has the mark but no path for all versions', async () => {
    show();
    await step(/ship: OPEN/);
    pick('All versions');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Version 1', 'No new version', 'Version 2']);
    await waitFor(() => expect(marked()).toEqual([['MOVING', LEFT]]));
    expect(labels()).toEqual({});
    fireEvent.click(await step(/validate: NEW/));
    expect(marked()).toEqual([['OPEN', 'The state at the chosen step']]);
  });

  it('says below a version that events without a version followed', async () => {
    show({ shown: 'a', state: 'OPEN' });
    fireEvent.click(await step(/1 later event without a new version/));
    expect(screen.getByRole('heading', { name: 'No new version' })).toHaveFocus();
  });

  it('closes the open step for another version, and never shows the steps of the one before', async () => {
    const { again } = show();
    fireEvent.click(await step(/ship: OPEN/));
    let answer: (page: unknown) => void = () => undefined;
    gateway.loadAuditEvents.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    again({ shown: 'a', state: 'OPEN' });
    expect(screen.queryByRole('button', { name: /ship: OPEN/ })).toBeNull();
    expect(screen.getAllByText('Loading…').length).toBeGreaterThan(0);
    await act(async () => answer({ items: A, hasNext: false }));
    expect(await step(/validate: NEW/)).toHaveAttribute('aria-expanded', 'false');
    expect(marked()).toEqual([['OPEN', LEFT]]);
  });

  it('keeps the path when the severity hides steps, and closes a step it hides', async () => {
    show();
    fireEvent.click(await step(/ship: OPEN/));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Severity' }));
    fireEvent.click(screen.getByTitle('ERROR'));
    expect(screen.queryByRole('button', { name: /ship: OPEN/ })).toBeNull();
    expect(await step(/notify: SHIPPED/)).toBeInTheDocument();
    expect(labels()).toEqual({ OPEN: 'start', SHIPPED: '1', MOVING: '2' });
    expect(marked()).toEqual([['MOVING', LEFT]]);
  });

  it('does not follow a click in the diagram', async () => {
    show();
    await step(/ship: OPEN/);
    fireEvent.click(await screen.findByRole('button', { name: 'diagram' }));
    expect(within(screen.getByRole('region', { name: 'State machine audit' })).queryByRole('button', { expanded: true })).toBeNull();
    expect(marked()).toEqual([['MOVING', LEFT]]);
  });

  it('draws the workflow when the events cannot be loaded, and asks for them again', async () => {
    gateway.loadAuditEvents.mockRejectedValue(new Error('down'));
    show();
    expect(await screen.findByText(/The events could not be loaded\./)).toBeInTheDocument();
    await waitFor(() => expect(marked()).toEqual([['MOVING', LEFT]]));
    gateway.loadAuditEvents.mockResolvedValue({ items: B, hasNext: false });
    fireEvent.click(within(screen.getByRole('region', { name: 'State machine audit' })).getByRole('button', { name: 'Try again' }));
    expect(await step(/ship: OPEN/)).toBeInTheDocument();
  });

  it('asks for the events of all versions again when they failed', async () => {
    const events = query({ isError: true });
    show({ events });
    await step(/ship: OPEN/);
    pick('All versions');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(events.refetch).toHaveBeenCalled();
  });

  it('shows the steps when the workflow cannot be loaded', async () => {
    workflows.loadWorkflow.mockRejectedValue(new Error('down'));
    show();
    expect(await screen.findByText('The workflow wf could not be loaded.')).toBeInTheDocument();
    expect(await step(/ship: OPEN/)).toBeInTheDocument();
  });

  it('names what the workflow no longer has, but not a transition that was only asked for', async () => {
    workflows.loadWorkflow.mockResolvedValue({ ...doc, states: { NEW: { transitions: [] }, OPEN: {}, MOVING: {} } });
    gateway.loadAuditEvents.mockResolvedValue({ items: [ev('b', 'TRANSITION_NOT_FOUND', { transition: 'typo' }, 'OPEN'), ...B], hasNext: false });
    show();
    expect(await screen.findByText('This is the workflow as it is now. It no longer has: ship, SHIPPED, notify.')).toBeInTheDocument();
  });

  it('shows the whole run for each version it saved, and marks where that version was', async () => {
    const recorded = split.cases['automated after, startNewTxOnDispatch false'] as unknown as { changes: EntityChange[]; events: AuditEvent[]; states: Record<string, string> };
    gateway.loadAuditEvents.mockImplementation(async (_id: string, o: { transactionId: string }) => ({ items: recorded.events.filter((e) => e.transactionId === o.transactionId), hasNext: false }));
    workflows.loadWorkflow.mockResolvedValue({ ...doc, name: 'handling', states: { A: { transitions: [{ name: 'go', next: 'B', manual: true }] }, B: { transitions: [{ name: 'next', next: 'C', manual: false }] }, C: {} } });
    const versions = buildVersions(recorded.changes, recorded.events);
    const [, second, third] = versions.map((v) => v.transactionId!);
    const given = { versions, events: query({ isSuccess: true, data: recorded.events }) };
    const { again } = show({ ...given, shown: second, state: recorded.states[second] });
    expect(await step(/next: B → C/)).toBeInTheDocument();
    expect(await step(/go: A → B/)).toBeInTheDocument();
    await waitFor(() => expect(labels()).toEqual({ A: 'start', B: '1', C: '2' }));
    expect(marked()).toEqual([['A', LEFT]]);
    again({ ...given, shown: third, state: recorded.states[third] });
    expect(await step(/go: A → B/)).toBeInTheDocument();
    expect(marked()).toEqual([['C', LEFT]]);
    // What the events of the first transaction say last is where the run ended, not where version 2 was.
    again({ ...given, shown: second, state: undefined });
    expect(marked()).toEqual([]);
  });

  // The version may belong to a run whose events are in other transactions, which only the entity's events tell.
  it('does not say that a version has no events while those of the entity load', async () => {
    gateway.loadAuditEvents.mockResolvedValue({ items: [], hasNext: false });
    const { again } = show({ events: query({ isPending: true, fetchStatus: 'fetching' }) });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByText('cyoda-go has no events for this version.')).toBeNull();
    again({ events: query({ isSuccess: true, data: [] }) });
    expect(await screen.findByText('cyoda-go has no events for this version.')).toBeInTheDocument();
  });

  it('asks for the transaction of the version even before the versions are there', async () => {
    show({ versions: [] });
    expect(await step(/ship: OPEN/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'This version' })).toBeInTheDocument();
  });
});
