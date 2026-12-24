import React from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { AxiosError } from 'axios';
import type { EntityChange } from '../../../api/instances';
import { parseExact } from '../../../api/exactJson';
import type { WorkflowDoc } from '../../../api/workflows/workflowDocTypes';
import { SESSION_QUERY_KEY } from '../../../auth/session';
import type { Json } from '../lib/json';
import { clockText } from '../timeline/format';
import { Unstyled } from '../../../components/__tests__/unstyled';

const gateway = { save: vi.fn(), load: vi.fn(), loadTransitionNames: vi.fn(), loadChanges: vi.fn() };
vi.mock('../../../api/instances', () => ({ getInstancesGateway: () => gateway }));
const workflows = { read: vi.fn() };
vi.mock('../../../api/workflows/HttpWorkflowGateway', () => ({
  readStoredWorkflows: (...a: unknown[]) => workflows.read(...a),
}));

import { Transitions, type TransitionsProps } from './Transitions';

const REF = { entityName: 'Shipment', modelVersion: 1 };
const DATA = parseExact('{"amount":12345678901234567890,"note":"a"}') as Json;
const LATEST = { data: DATA, transactionId: 'tx-8', state: 'BOOKED' };

const flow = (name: string, states: WorkflowDoc['states']): WorkflowDoc => ({ version: '1.0', name, initialState: 'NEW', active: true, states });
const WORKFLOWS: WorkflowDoc[] = [
  flow('wf', {
    BOOKED: {
      transitions: [
        { name: 'Cancel', next: 'CANCELLED', manual: true },
        { name: 'Depart', next: 'IN_TRANSIT', manual: true },
        { name: 'Auto', next: 'X', manual: false },
        { name: 'Odd', next: 'A', manual: true },
      ],
    },
    IN_TRANSIT: { transitions: [{ name: 'Arrive', next: 'ARRIVED', manual: true }, { name: 'Cancel', next: 'CANCELLED', manual: true }] },
  }),
  flow('wf2', { BOOKED: { transitions: [{ name: 'Odd', next: 'B', manual: true }] } }),
];

// A fixed midday, so that "minutes ago" never crosses midnight and the clock-only texts stay stable.
const NOW = new Date('2026-06-15T12:00:00');
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});
const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();
const change = (tx: string, user: string, minutesAgo: number, type: EntityChange['changeType'] = 'UPDATE'): EntityChange => ({
  transactionId: tx, timestamp: at(minutesAgo), user, changeType: type,
});
const BEFORE: EntityChange[] = Array.from({ length: 8 }, (_, i) => change(`tx-${8 - i}`, 'ann', 60 + i, i === 7 ? 'CREATE' : 'UPDATE'));

function problem(status: number | undefined, errorCode?: string, detail = 'boom') {
  if (status === undefined) return new AxiosError('Network Error', 'ERR_NETWORK');
  const data = { status, detail, properties: errorCode ? { errorCode } : {} };
  return new AxiosError('failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
    status, data, statusText: '', headers: {}, config: {} as never,
  });
}

let client: QueryClient;
const onFired = vi.fn();

function renderIt(props: Partial<TransitionsProps> = {}) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(SESSION_QUERY_KEY, { environmentName: 'x', provider: { displayName: 'p' }, person: { id: 's-ann', displayName: 'ann' } });
  const all: TransitionsProps = { entityId: 'e1', modelRef: REF, latest: LATEST, onFired, ...props };
  return render(
    <App>
      <QueryClientProvider client={client}>
        <Transitions {...all} />
      </QueryClientProvider>
    </App>,
    { wrapper: Unstyled },
  );
}

const button = () => screen.getByRole('button', { name: 'Transitions' });
async function openMenu() {
  const user = userEvent.setup();
  renderIt();
  await user.click(button());
  return { user, menu: await screen.findByRole('menu') };
}
async function ask(name: string) {
  const { user, menu } = await openMenu();
  await user.click(await within(menu).findByRole('menuitem', { name: new RegExp(`^${name}`) }));
  return { user, dialog: await screen.findByRole('dialog', { name: `Fire ${name}?` }) };
}
const fire = (dialog: HTMLElement, name: string) => within(dialog).getByRole('button', { name: `Fire ${name}` });

beforeEach(() => {
  vi.clearAllMocks();
  gateway.save.mockResolvedValue({ transactionId: 'tx-9' });
  gateway.load.mockResolvedValue({ data: DATA, meta: { transactionId: 'tx-8', state: 'BOOKED' } });
  gateway.loadTransitionNames.mockResolvedValue(['Cancel', 'Depart', 'Auto', 'Odd']);
  gateway.loadChanges.mockResolvedValue(BEFORE);
  workflows.read.mockResolvedValue(WORKFLOWS);
});

describe('Transitions', () => {
  it('lists the manual transitions cyoda-go offers, with where they lead', async () => {
    const { menu } = await openMenu();
    await within(menu).findByRole('menuitem', { name: 'Cancel to CANCELLED' });
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
      'Cancel to CANCELLED', 'Depart to IN_TRANSIT', 'Odd',
    ]);
    expect(gateway.loadTransitionNames).toHaveBeenCalledWith('e1');
    expect(workflows.read).toHaveBeenCalledWith(REF);
  });

  it('says when no manual transition leads out of the state', async () => {
    gateway.loadTransitionNames.mockResolvedValue(['Auto']);
    const { menu } = await openMenu();
    expect(await within(menu).findByText('No manual transition leads out of BOOKED.')).toBeInTheDocument();
  });

  it('says when the transitions cannot be loaded, and tries again', async () => {
    gateway.loadTransitionNames.mockRejectedValueOnce(new Error('down'));
    const { user, menu } = await openMenu();
    expect(await within(menu).findByText('The transitions could not be loaded.')).toBeInTheDocument();
    await user.click(within(menu).getByRole('menuitem', { name: 'Try again' }));
    expect(await within(screen.getByRole('menu')).findByRole('menuitem', { name: 'Cancel to CANCELLED' })).toBeInTheDocument();
  });

  it('asks first, naming both states; Keep sends nothing', async () => {
    const { user, dialog } = await ask('Cancel');
    expect(dialog).toHaveTextContent('The state goes from BOOKED to CANCELLED. The data stays as it is, unless the workflow changes it.');
    expect(fire(dialog, 'Cancel')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Keep as BOOKED' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(gateway.save).not.toHaveBeenCalled();
  });

  it('says the workflow decides when the workflows disagree on the target', async () => {
    const { dialog } = await ask('Odd');
    expect(dialog).toHaveTextContent('The workflow decides the next state. The data stays as it is, unless the workflow changes it.');
  });

  it('sends the loaded data unchanged with If-Match, and says when it fired', async () => {
    const { user, dialog } = await ask('Cancel');
    await user.click(fire(dialog, 'Cancel'));
    await waitFor(() => expect(onFired).toHaveBeenCalledWith('tx-9', 'tx-8'));
    expect(gateway.save).toHaveBeenCalledTimes(1);
    expect(gateway.save).toHaveBeenCalledWith('e1', DATA, 'tx-8', 'Cancel');
    expect(gateway.save.mock.calls[0][1]).toBe(DATA);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('is off with its reason, and opens nothing', async () => {
    const user = userEvent.setup();
    renderIt({ off: { reason: 'Finish or cancel the edit first.' } });
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    expect(button()).toHaveAccessibleDescription('Finish or cancel the edit first.');
    await user.click(button());
    expect(screen.queryByRole('menu')).toBeNull();
    expect(gateway.loadTransitionNames).not.toHaveBeenCalled();
  });

  it('says why it is off while the entity or its model is not there', () => {
    renderIt({ latest: undefined });
    expect(button()).toHaveAccessibleDescription('The latest version is not loaded.');
  });

  it('says why it is off without the model', () => {
    renderIt({ modelRef: undefined });
    expect(button()).toHaveAccessibleDescription('Without the model of this entity, its transitions are not known.');
  });

  it('gives the focus back to Transitions after firing', async () => {
    const { user, dialog } = await ask('Cancel');
    await user.click(fire(dialog, 'Cancel'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(button()).toHaveFocus());
  });

  it('sends once on a double click', async () => {
    let answer: (value: unknown) => void = () => undefined;
    gateway.save.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { user, dialog } = await ask('Cancel');
    await user.dblClick(fire(dialog, 'Cancel'));
    await act(async () => answer({ transactionId: 'tx-9' }));
    await waitFor(() => expect(onFired).toHaveBeenCalledTimes(1));
    expect(gateway.save).toHaveBeenCalledTimes(1);
  });

  describe('outcomes', () => {
    it('after a refusal shows cyoda-go\'s reason', async () => {
      gateway.save.mockRejectedValue(problem(400, 'TRANSITION_NOT_FOUND', 'transition Cancel not found'));
      const { user, dialog } = await ask('Cancel');
      await user.click(fire(dialog, 'Cancel'));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('transition Cancel not found');
      expect(onFired).not.toHaveBeenCalled();
      // Not found: firing it again on the same question cannot work.
      expect(fire(dialog, 'Cancel')).toHaveAttribute('aria-disabled', 'true');
      expect(fire(dialog, 'Cancel')).toHaveAccessibleDescription('Cancel is no longer offered.');
    });

    it('keeps Fire off until it is known that the transition is offered on the newer version, and moves the focus into the question', async () => {
      gateway.save.mockRejectedValue(problem(412, 'ENTITY_MODIFIED'));
      gateway.loadChanges.mockResolvedValue([change('tx-9', 'ada', 5), ...BEFORE]);
      const { user, dialog } = await ask('Cancel');
      await user.click(fire(dialog, 'Cancel'));
      const review = await within(dialog).findByRole('button', { name: 'Review against version 9' });
      expect(fire(dialog, 'Cancel')).toHaveAccessibleDescription('Review against version 9 first.');
      gateway.load.mockResolvedValue({ data: DATA, meta: { transactionId: 'tx-9', state: 'BOOKED' } });
      let answer: (names: string[]) => void = () => undefined;
      gateway.loadTransitionNames.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
      await user.click(review);
      await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Review against version 9' })).toBeNull());
      expect(within(dialog).getByRole('button', { name: 'Keep as BOOKED' })).toHaveFocus();
      expect(fire(dialog, 'Cancel')).toHaveAttribute('aria-disabled', 'true');
      expect(fire(dialog, 'Cancel')).toHaveAccessibleDescription('Checking whether Cancel is still offered…');
      await act(async () => answer(['Cancel']));
      await waitFor(() => expect(fire(dialog, 'Cancel')).not.toHaveAttribute('aria-disabled'));
    });

    it('when somebody saved first, says who and when, and asks again on their version', async () => {
      gateway.save.mockRejectedValue(problem(412, 'ENTITY_MODIFIED'));
      gateway.loadChanges.mockResolvedValue([change('tx-9', 'ada', 5), ...BEFORE]);
      const { user, dialog } = await ask('Cancel');
      await user.click(fire(dialog, 'Cancel'));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        `ada saved version 9 at ${clockText(at(5))}, after you opened this one.`,
      );
      expect(fire(dialog, 'Cancel')).toHaveAttribute('aria-disabled', 'true');

      const theirs = parseExact('{"amount":12345678901234567890,"note":"b"}') as Json;
      gateway.load.mockResolvedValue({ data: theirs, meta: { transactionId: 'tx-9', state: 'IN_TRANSIT' } });
      gateway.loadTransitionNames.mockResolvedValue(['Arrive', 'Cancel']);
      await user.click(within(dialog).getByRole('button', { name: 'Review against version 9' }));
      await waitFor(() => expect(dialog).toHaveTextContent('The state goes from IN_TRANSIT to CANCELLED.'));
      expect(within(dialog).getByRole('button', { name: 'Keep as IN_TRANSIT' })).toBeInTheDocument();
      gateway.save.mockResolvedValue({ transactionId: 'tx-10' });
      await user.click(fire(dialog, 'Cancel'));
      await waitFor(() => expect(onFired).toHaveBeenCalledWith('tx-10', 'tx-9'));
      expect(gateway.save).toHaveBeenLastCalledWith('e1', theirs, 'tx-9', 'Cancel');
    });

    it('says when the transition is no longer offered on the newer version', async () => {
      gateway.save.mockRejectedValue(problem(409, 'CONFLICT'));
      gateway.loadChanges.mockResolvedValue([change('tx-9', 'ada', 5), ...BEFORE]);
      const { user, dialog } = await ask('Depart');
      await user.click(fire(dialog, 'Depart'));
      gateway.load.mockResolvedValue({ data: DATA, meta: { transactionId: 'tx-9', state: 'IN_TRANSIT' } });
      gateway.loadTransitionNames.mockResolvedValue(['Arrive']);
      await user.click(await within(dialog).findByRole('button', { name: 'Review against version 9' }));
      expect(await within(dialog).findByText('Nothing was sent: Depart is no longer offered. Choose again.')).toBeInTheDocument();
      expect(fire(dialog, 'Depart')).toHaveAttribute('aria-disabled', 'true');
    });

    it('when it is not known whether it fired, never sends again by itself and checks', async () => {
      gateway.save.mockRejectedValue(problem(undefined));
      const { user, dialog } = await ask('Cancel');
      await user.click(fire(dialog, 'Cancel'));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('It is not known whether Cancel fired.');
      expect(fire(dialog, 'Cancel')).toHaveAttribute('aria-disabled', 'true');
      gateway.loadChanges.mockResolvedValueOnce([change('tx-9', 'ann', 1), ...BEFORE]);
      gateway.load.mockResolvedValue({ data: DATA, meta: { transactionId: 'tx-9', state: 'CANCELLED' } });
      await user.click(within(dialog).getByRole('button', { name: 'Check' }));
      await waitFor(() => expect(onFired).toHaveBeenCalledWith('tx-9', 'tx-8'));
      expect(gateway.save).toHaveBeenCalledTimes(1);
    });

    it('after a check finds a newer version by somebody else, or by this person but different, leads to it', async () => {
      gateway.save.mockRejectedValue(problem(undefined));
      const { user, dialog } = await ask('Cancel');
      await user.click(fire(dialog, 'Cancel'));
      gateway.loadChanges.mockResolvedValueOnce([change('tx-9', 'ada', 1), ...BEFORE]);
      await user.click(await within(dialog).findByRole('button', { name: 'Check' }));
      expect(await within(dialog).findByText(`ada saved version 9 at ${clockText(at(1))}, after you opened this one.`)).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Review against version 9' })).toBeInTheDocument();
      expect(fire(dialog, 'Cancel')).toHaveAccessibleDescription('Review against version 9 first.');

      gateway.loadChanges.mockResolvedValueOnce([change('tx-9', 'ann', 1), ...BEFORE]);
      gateway.load.mockResolvedValue({ data: parseExact('{"amount":1}'), meta: { transactionId: 'tx-9', state: 'CANCELLED' } });
      await user.click(within(dialog).getByRole('button', { name: 'Check' }));
      expect(await within(dialog).findByText('Version 9 by you differs from what you sent. Part of this transition may be in it.')).toBeInTheDocument();
      expect(onFired).not.toHaveBeenCalled();
    });

    it('says when there is no newer version so far, and lets the person fire again', async () => {
      gateway.save.mockRejectedValue(problem(undefined));
      const { user, dialog } = await ask('Cancel');
      await user.click(fire(dialog, 'Cancel'));
      await user.click(await within(dialog).findByRole('button', { name: 'Check' }));
      expect(await within(dialog).findByText('There is no newer version so far. You can fire it again.')).toBeInTheDocument();
      expect(fire(dialog, 'Cancel')).not.toHaveAttribute('aria-disabled');
    });
  });
});
