import React from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { AxiosError } from 'axios';
import type { EntityChange } from '../../../api/instances';
import { ExactNumber, parseExact } from '../../../api/exactJson';
import type { WorkflowDoc } from '../../../api/workflows/workflowDocTypes';
import { SESSION_QUERY_KEY } from '../../../auth/session';
import type { Json } from '../lib/json';
import { parseSimpleView } from '../lib/model';
import type { Version } from '../lib/versions';
import { clockText } from '../timeline/format';
import { Unstyled } from '../../../components/__tests__/unstyled';

const gateway = { save: vi.fn(), load: vi.fn(), loadTransitionNames: vi.fn(), loadChanges: vi.fn() };
vi.mock('../../../api/instances', () => ({ getInstancesGateway: () => gateway }));
const models = { validateData: vi.fn(), loadSimpleView: vi.fn() };
vi.mock('../../../api/models', () => ({
  validateData: (...a: unknown[]) => models.validateData(...a),
  loadSimpleView: (...a: unknown[]) => models.loadSimpleView(...a),
}));
const workflows = { read: vi.fn() };
vi.mock('../../../api/workflows/HttpWorkflowGateway', () => ({
  readStoredWorkflows: (...a: unknown[]) => workflows.read(...a),
}));

import { Review, type ReviewProps } from './Review';

const REF = { entityName: 'Shipment', modelVersion: 1 };
const VIEW = {
  model: {
    $: { '#.legs': 'OBJECT', '.amount': 'BIG_INTEGER', '.note': 'STRING', '.other': 'STRING', '.reference': 'STRING' },
    '$.legs[*]': { '#': 'ARRAY_ELEMENT', '.m': 'STRING' },
  },
  uniqueKeys: [{ id: 'by-reference', fields: ['$.reference'] }],
};
const MODEL = parseSimpleView(VIEW);
const WITH_ZZ = { ...VIEW, model: { ...VIEW.model, $: { ...VIEW.model.$, '.zz': 'INTEGER' } } };

const LOADED = parseExact('{"amount":1,"legs":[{"m":"x"}],"note":"a","other":7,"reference":"R1"}') as Json;
const DATA = parseExact('{"amount":12345678901234567890,"legs":[{"m":"x"},{"m":"y"}],"other":7,"reference":"R2","zz":5}') as Json;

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
const VERSION: Version = {
  number: 8, transactionId: 'tx-8', time: at(60), person: 'ann', kind: 'saved', transitions: [], state: 'BOOKED',
};
const change = (tx: string, user: string | undefined, minutesAgo: number, type: EntityChange['changeType'] = 'UPDATE'): EntityChange => ({
  transactionId: tx, timestamp: at(minutesAgo), user, changeType: type,
});
const BEFORE: EntityChange[] = Array.from({ length: 8 }, (_, i) => change(`tx-${8 - i}`, 'ann', 60 + i, i === 7 ? 'CREATE' : 'UPDATE'));
const NINE_BY_ADA = [change('tx-9', 'ada', 5), ...BEFORE];

const flow = (states: WorkflowDoc['states']): WorkflowDoc => ({ version: '1.0', name: 'wf', initialState: 'NEW', active: true, states });
const WORKFLOWS: WorkflowDoc[] = [
  flow({ BOOKED: { transitions: [{ name: 'Depart', next: 'IN_TRANSIT', manual: true }, { name: 'Odd', next: 'A', manual: true }] } }),
  { ...flow({ BOOKED: { transitions: [{ name: 'Odd', next: 'B', manual: true }] } }), name: 'wf2' },
];

function problem(status: number | undefined, errorCode?: string, detail = 'boom', more: Record<string, unknown> = {}) {
  if (status === undefined) return new AxiosError('Network Error', 'ERR_NETWORK');
  const data = { status, detail, properties: { ...(errorCode ? { errorCode } : {}), ...more } };
  return new AxiosError('failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
    status, data, statusText: '', headers: {}, config: {} as never,
  });
}

let client: QueryClient;
const handlers = { onSaved: vi.fn(), onBack: vi.fn(), onRebased: vi.fn(), onChange: vi.fn() };

function renderReview(props: Partial<ReviewProps> = {}) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(SESSION_QUERY_KEY, { environmentName: 'x', provider: { displayName: 'p' }, person: { id: 's-ann', displayName: 'ann' } });
  const all: ReviewProps = {
    entityId: 'e1', loaded: LOADED, data: DATA, version: VERSION, modelRef: REF, model: MODEL, ...handlers, ...props,
  };
  const view = render(
    <App>
      <QueryClientProvider client={client}>
        <Review {...all} />
      </QueryClientProvider>
    </App>,
    { wrapper: Unstyled },
  );
  return { ...view, props: all };
}

const dialog = () => screen.getByRole('dialog');
const saveButton = () => within(dialog()).getByRole('button', { name: 'Save' });
const changeItem = (path: string) => within(screen.getByRole('list', { name: 'Changes' })).getByText(path, { selector: 'code' }).closest('li')!;
const fits = () => screen.findByText('The data fits the model.');

beforeEach(() => {
  vi.clearAllMocks();
  gateway.save.mockResolvedValue({ transactionId: 'tx-9' });
  gateway.load.mockResolvedValue({ data: {}, meta: { transactionId: 'tx-8', state: 'BOOKED' } });
  gateway.loadTransitionNames.mockResolvedValue(['Depart', 'Odd']);
  gateway.loadChanges.mockResolvedValue(BEFORE);
  models.validateData.mockResolvedValue({ fits: true, message: '' });
  models.loadSimpleView.mockResolvedValue(VIEW);
  workflows.read.mockResolvedValue(WORKFLOWS);
});

describe('Review', () => {
  it('lists every change with both values in full, and sends exactly that data', async () => {
    const user = userEvent.setup();
    renderReview();
    expect(dialog()).toHaveAccessibleName('5 changes to save');
    expect(changeItem('$.amount')).toHaveTextContent(/^Changed \$\.amount1 → now 12345678901234567890$/);
    expect(changeItem('$.reference')).toHaveTextContent(/Changed \$\.reference"R1" → now "R2"/);
    expect(changeItem('$.note')).toHaveTextContent(/^Removed \$\.note"a"$/);
    expect(changeItem('$.legs[1]')).toHaveTextContent(/^Added \$\.legs\[1\]\{\s*"m": "y"\s*\}$/);
    expect(changeItem('$.zz')).toHaveTextContent(/^Added \$\.zz5$/);
    await fits();
    await user.click(saveButton());
    await waitFor(() => expect(handlers.onSaved).toHaveBeenCalledWith('tx-9', undefined));
    expect(gateway.save).toHaveBeenCalledTimes(1);
    expect(gateway.save.mock.calls[0][1]).toBe(DATA);
    expect(gateway.save).toHaveBeenCalledWith('e1', DATA, 'tx-8', undefined);
    expect(models.validateData).toHaveBeenCalledWith(REF, DATA);
  });

  it('says "1 change to save" for one', () => {
    renderReview({ data: { ...(LOADED as object), note: 'b' } });
    expect(dialog()).toHaveAccessibleName('1 change to save');
  });

  it('keeps Save off while the data is being checked', async () => {
    models.validateData.mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    renderReview();
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
    await user.click(saveButton());
    expect(gateway.save).not.toHaveBeenCalled();
  });

  it('warns about a unique key', () => {
    renderReview();
    expect(changeItem('$.reference')).toHaveTextContent('Part of the unique key by-reference. The save fails if another entity has this value.');
    expect(changeItem('$.amount')).not.toHaveTextContent('unique key');
  });

  describe('when the data does not fit the model', () => {
    const MISFITS =
      'Validation failed: zz: unexpected field not present in model; legs[1].m: value of type INTEGER is not compatible with [STRING]; other: value of type INTEGER is not compatible with [STRING]; depth exceeded';
    beforeEach(() => {
      models.validateData.mockResolvedValue({ fits: false, message: MISFITS });
    });

    it('warns, places each misfit, and keeps Save off until the person agrees', async () => {
      const user = userEvent.setup();
      renderReview();
      const warning = await screen.findByText('This data does not fit the model of Shipment.1.');
      expect(warning.closest('.ant-alert')).toHaveTextContent(
        'Either cyoda-go refuses the save, or it changes the model for every Shipment.1, if the model allows that. The model change stays even if the save itself fails.',
      );
      expect(changeItem('$.zz')).toHaveTextContent('unexpected field not present in model');
      expect(changeItem('$.legs[1]')).toHaveTextContent('$.legs[1].m value of type INTEGER is not compatible with [STRING]');
      const before = screen.getByRole('region', { name: 'Did not fit before you edited' });
      expect(before).toHaveTextContent('$.other value of type INTEGER is not compatible with [STRING]');
      expect(screen.getByText('depth exceeded')).toBeInTheDocument();
      expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
      await user.click(saveButton());
      expect(gateway.save).not.toHaveBeenCalled();

      await user.click(screen.getByRole('checkbox', { name: 'Save anyway, and let it change the model' }));
      expect(saveButton()).not.toHaveAttribute('aria-disabled');
      await user.click(saveButton());
      await waitFor(() => expect(handlers.onSaved).toHaveBeenCalled());
      // A save that may change the model checks the latest version first.
      expect(gateway.load).toHaveBeenCalledWith('e1', { muteErrors: true });
    });

    it('says what changed in the model after the save', async () => {
      models.loadSimpleView.mockResolvedValue(WITH_ZZ);
      const user = userEvent.setup();
      renderReview();
      await user.click(await screen.findByRole('checkbox', { name: 'Save anyway, and let it change the model' }));
      await user.click(saveButton());
      await waitFor(() => expect(handlers.onSaved).toHaveBeenCalledWith('tx-9', 'The model changed: $.zz, INTEGER, is new.'));
    });

    it('says when the model is unchanged', async () => {
      const user = userEvent.setup();
      renderReview();
      await user.click(await screen.findByRole('checkbox', { name: 'Save anyway, and let it change the model' }));
      await user.click(saveButton());
      await waitFor(() => expect(handlers.onSaved).toHaveBeenCalledWith('tx-9', 'The model is unchanged.'));
    });

    it('says what changed in the model also after a refusal', async () => {
      gateway.save.mockRejectedValue(problem(400, 'BAD_REQUEST', 'no'));
      models.loadSimpleView.mockResolvedValue(WITH_ZZ);
      const user = userEvent.setup();
      renderReview();
      await user.click(await screen.findByRole('checkbox', { name: 'Save anyway, and let it change the model' }));
      await user.click(saveButton());
      expect(await screen.findByText('The model changed: $.zz, INTEGER, is new.')).toBeInTheDocument();
    });

    it('sends nothing when the check before saving fails, and tries again', async () => {
      gateway.load.mockRejectedValueOnce(problem(503, undefined, 'unavailable'));
      const user = userEvent.setup();
      renderReview();
      await user.click(await screen.findByRole('checkbox', { name: 'Save anyway, and let it change the model' }));
      await user.click(saveButton());
      const alert = await screen.findByText('Nothing was sent: the check before saving failed.');
      expect(alert.closest('[role="alert"]')).toHaveTextContent('unavailable');
      expect(gateway.save).not.toHaveBeenCalled();
      await user.click(within(alert.closest('[role="alert"]') as HTMLElement).getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(handlers.onSaved).toHaveBeenCalled());
    });
  });

  it('keeps Save off when the model cannot be asked, and tries again', async () => {
    models.validateData.mockRejectedValueOnce(problem(undefined));
    const user = userEvent.setup();
    renderReview();
    const said = await screen.findByText('The model could not be asked whether the data fits.');
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
    await user.click(within(said.closest('.ant-alert') as HTMLElement).getByRole('button', { name: 'Try again' }));
    await fits();
    expect(saveButton()).not.toHaveAttribute('aria-disabled');
  });

  describe('how to save', () => {
    it('keeps the state first, then offers the transitions with their targets', async () => {
      const user = userEvent.setup();
      renderReview();
      const keep = screen.getByRole('radio', { name: 'Keep the state BOOKED' });
      expect(keep).toBeChecked();
      expect(screen.getByText('Automatic transitions may still run after the save.')).toBeInTheDocument();
      const depart = await screen.findByRole('radio', { name: 'Depart, to IN_TRANSIT' });
      expect(screen.getByRole('radio', { name: 'Odd' })).toBeInTheDocument();
      expect(screen.getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual([
        'Keep the state BOOKED', 'Depart, to IN_TRANSIT', 'Odd',
      ]);
      expect(gateway.loadTransitionNames).toHaveBeenCalledWith('e1');
      expect(workflows.read).toHaveBeenCalledWith(REF);
      await user.click(depart);
      await fits();
      await user.click(saveButton());
      await waitFor(() => expect(gateway.save).toHaveBeenCalledWith('e1', DATA, 'tx-8', 'Depart'));
    });

    it.each([
      ['the names', () => gateway.loadTransitionNames.mockRejectedValueOnce(problem(500))],
      ['the workflows', () => workflows.read.mockRejectedValueOnce(problem(500))],
    ])('offers only to keep the state when %s cannot be loaded, and tries again', async (_what, arrange) => {
      arrange();
      const user = userEvent.setup();
      renderReview();
      const said = await screen.findByText('The transitions could not be loaded.');
      expect(screen.getAllByRole('radio')).toHaveLength(1);
      await user.click(within(said.parentElement as HTMLElement).getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('radio', { name: 'Depart, to IN_TRANSIT' })).toBeInTheDocument();
    });
  });

  it('sends one request for two clicks on Save, or Enter twice', async () => {
    let finish: (v: { transactionId: string }) => void = () => {};
    gateway.save.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    renderReview();
    await fits();
    await user.dblClick(saveButton());
    saveButton().focus();
    await user.keyboard('{Enter}{Enter}');
    expect(gateway.save).toHaveBeenCalledTimes(1);
    finish({ transactionId: 'tx-9' });
    await waitFor(() => expect(handlers.onSaved).toHaveBeenCalledTimes(1));
  });

  it('sends one request for two clicks that come before the page draws again', async () => {
    gateway.save.mockReturnValue(new Promise(() => {}));
    renderReview();
    await fits();
    const save = saveButton();
    act(() => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(gateway.save).toHaveBeenCalledTimes(1);
  });

  it('moves the focus into the dialog when it opens', async () => {
    renderReview();
    await waitFor(() => expect(dialog().contains(document.activeElement)).toBe(true));
  });

  it('says the warning about the model in a live region that is there before it', async () => {
    let answer: (v: unknown) => void = () => {};
    models.validateData.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderReview();
    const live = within(dialog()).getAllByRole('status').find((el) => el.classList.contains('entity-page__sr'))!;
    expect(live).toHaveTextContent('');
    await act(async () => answer({ fits: false, message: 'Validation failed: zz: unexpected field not present in model' }));
    await waitFor(() => expect(live).toHaveTextContent('This data does not fit the model of Shipment.1.'));
  });

  it('takes the tick back when the data changes', async () => {
    models.validateData.mockResolvedValue({ fits: false, message: 'Validation failed: zz: unexpected field not present in model' });
    const user = userEvent.setup();
    const view = renderReview();
    const tick = await screen.findByRole('checkbox', { name: 'Save anyway, and let it change the model' });
    await user.click(tick);
    expect(tick).toBeChecked();
    view.rerender(
      <App>
        <QueryClientProvider client={client}>
          <Review {...view.props} data={{ ...(DATA as object), note: 'new' }} />
        </QueryClientProvider>
      </App>,
    );
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Save anyway, and let it change the model' })).not.toBeChecked());
  });

  describe('after a refusal', () => {
    it('shows the reason at its change and goes back to editing with everything kept', async () => {
      gateway.save.mockRejectedValue(problem(400, 'VALIDATION_FAILED', 'VALIDATION_FAILED: Validation failed: zz: unexpected field not present in model'));
      const user = userEvent.setup();
      renderReview();
      await fits();
      await user.click(saveButton());
      const reason = await within(changeItem('$.zz')).findByRole('alert');
      expect(reason).toHaveTextContent('VALIDATION_FAILED: Validation failed: zz: unexpected field not present in model');
      await user.click(within(dialog()).getByRole('button', { name: 'Back to editing' }));
      expect(handlers.onBack).toHaveBeenCalled();
      expect(handlers.onChange).not.toHaveBeenCalled();
      expect(handlers.onSaved).not.toHaveBeenCalled();
    });

    it('shows a reason that names no change below the changes', async () => {
      gateway.save.mockRejectedValue(problem(409, 'UNIQUE_VIOLATION', 'key by-reference taken'));
      const user = userEvent.setup();
      renderReview();
      await fits();
      await user.click(saveButton());
      expect(await screen.findByRole('alert')).toHaveTextContent('key by-reference taken');
    });

    it('says the entity may have moved to another workflow when the transition is not found', async () => {
      gateway.save.mockRejectedValue(problem(400, 'TRANSITION_NOT_FOUND', 'transition Depart not found'));
      const user = userEvent.setup();
      renderReview();
      await user.click(await screen.findByRole('radio', { name: 'Depart, to IN_TRANSIT' }));
      await fits();
      await user.click(saveButton());
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'transition Depart not found Your changes may have moved the entity to another workflow.',
      );
    });
  });

  describe('when somebody saved first', () => {
    it('says who and when, and reviews against their version', async () => {
      gateway.save.mockRejectedValue(problem(412, 'ENTITY_MODIFIED'));
      gateway.loadChanges.mockResolvedValue(NINE_BY_ADA);
      const theirs = parseExact('{"amount":2,"legs":[{"m":"x"}],"note":"a","other":7,"reference":"R1"}') as Json;
      gateway.load.mockResolvedValue({ data: theirs, meta: { transactionId: 'tx-9', state: 'BOOKED' } });
      const user = userEvent.setup();
      renderReview();
      await fits();
      await user.click(saveButton());
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(`ada saved version 9 at ${clockText(at(5))}, after you opened this one. Your changes are kept.`);
      expect(alert).not.toHaveTextContent('Part of your save');
      expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
      expect(saveButton()).toHaveAccessibleDescription('Review against version 9 first.');
      await user.click(screen.getByRole('button', { name: 'Review against version 9' }));
      await waitFor(() => expect(handlers.onRebased).toHaveBeenCalledWith(theirs, 'tx-9'));
      expect(client.getQueryData(['entity', 'e1', 'latest'])).toEqual({ data: theirs, meta: { transactionId: 'tx-9', state: 'BOOKED' } });
    });

    it('keeps the choices still while the newest version loads and while saving', async () => {
      const theirs = parseExact('{"amount":2,"legs":[{"m":"x"}],"other":7,"reference":"R1"}') as Json;
      const rebased = { data: theirs, overlapping: [{ kind: 'changed' as const, path: ['amount'], before: 1, after: 3 }], unplaced: [] };
      gateway.save.mockRejectedValue(problem(412, 'ENTITY_MODIFIED'));
      gateway.loadChanges.mockResolvedValue([change('tx-10', 'ada', 2), ...NINE_BY_ADA]);
      const user = userEvent.setup();
      renderReview({ loaded: theirs, data: { ...(theirs as object), note: 'mine' }, version: { ...VERSION, number: 9, transactionId: 'tx-9' }, rebased });
      const choice = () => within(screen.getByRole('radiogroup', { name: '$.amount' })).getByRole('radio', { name: 'Mine: 3' });
      await fits();
      let release: () => void = () => {};
      gateway.save.mockImplementationOnce(() => new Promise((_, reject) => (release = () => reject(problem(412, 'ENTITY_MODIFIED')))));
      await user.click(saveButton());
      expect(choice()).toBeDisabled();
      await act(async () => release());
      await screen.findByRole('button', { name: 'Review against version 10' });
      expect(choice()).not.toBeDisabled();
      let answer: () => void = () => {};
      gateway.load.mockImplementationOnce(
        () => new Promise((resolve) => (answer = () => resolve({ data: theirs, meta: { transactionId: 'tx-10', state: 'BOOKED' } }))),
      );
      await user.click(screen.getByRole('button', { name: 'Review against version 10' }));
      expect(choice()).toBeDisabled();
      await act(async () => answer());
      await waitFor(() => expect(choice()).not.toBeDisabled());
    });

    it('drops a change to redo from the list once the data has it', () => {
      renderReview({
        data: { ...(LOADED as object), note: 'q' },
        version: { ...VERSION, number: 9, transactionId: 'tx-9' },
        rebased: { data: LOADED, overlapping: [], unplaced: [{ kind: 'changed', path: ['note'], before: 'x', after: 'q' }] },
      });
      expect(screen.queryByRole('region', { name: 'Redo these in the editor' })).toBeNull();
    });

    it('says when part of the save may be in it', async () => {
      gateway.save.mockRejectedValue(problem(409, 'CONFLICT'));
      gateway.loadChanges.mockResolvedValue([change('tx-9', 'ann', 1), ...BEFORE]);
      const user = userEvent.setup();
      renderReview();
      await fits();
      await user.click(saveButton());
      expect(await screen.findByRole('alert')).toHaveTextContent('Part of your save may be in it.');
    });

    it('shows the overlapping changes with both values, theirs by default, and the ones to redo', async () => {
      const user = userEvent.setup();
      // Theirs: amount 2; mine: amount 3, both on version 8. Mine at legs[0].m could not be placed.
      const theirs = parseExact('{"amount":2,"legs":[{"m":"z"},{"m":"w"}],"other":7,"reference":"R1"}') as Json;
      renderReview({
        loaded: theirs,
        data: { ...(theirs as object), note: 'mine' },
        version: { ...VERSION, number: 9, transactionId: 'tx-9' },
        rebased: {
          data: theirs,
          overlapping: [{ kind: 'changed', path: ['amount'], before: 1, after: 3 }],
          unplaced: [{ kind: 'changed', path: ['legs', 0, 'm'], before: 'x', after: 'q' }],
        },
      });
      expect(dialog()).toHaveAccessibleName('1 change to save');
      const both = screen.getByRole('radiogroup', { name: '$.amount' });
      expect(within(both).getByRole('radio', { name: 'Theirs: 2' })).toBeChecked();
      await user.click(within(both).getByRole('radio', { name: 'Mine: 3' }));
      expect(handlers.onChange).toHaveBeenCalledWith(expect.objectContaining({ amount: 3, note: 'mine' }));
      const redo = screen.getByRole('region', { name: 'Redo these in the editor' });
      expect(redo).toHaveTextContent('$.legs[0].m "q"');
    });
  });

  describe('when it is not known whether it was saved', () => {
    beforeEach(() => {
      gateway.save.mockRejectedValue(problem(undefined));
    });

    it('says so and never sends again by itself; Check finds this save in a newer version by this person', async () => {
      gateway.loadChanges.mockResolvedValueOnce([change('tx-9', 'ann', 1), ...BEFORE]);
      gateway.load.mockResolvedValue({ data: DATA, meta: { transactionId: 'tx-9', state: 'BOOKED' } });
      const user = userEvent.setup();
      renderReview();
      await fits();
      await user.click(saveButton());
      expect(await screen.findByRole('alert')).toHaveTextContent('It is not known whether this was saved.');
      expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
      await user.click(screen.getByRole('button', { name: 'Check' }));
      await waitFor(() => expect(handlers.onSaved).toHaveBeenCalledWith('tx-9', undefined));
      expect(gateway.load).toHaveBeenCalledWith('e1', { transactionId: 'tx-9', muteErrors: true });
      expect(gateway.save).toHaveBeenCalledTimes(1);
    });

    it('says only what is known when the newer version by this person differs from what was sent, and keeps the draft', async () => {
      gateway.loadChanges.mockResolvedValueOnce([change('tx-9', 'ann', 1), ...BEFORE]);
      gateway.load.mockResolvedValue({ data: LOADED, meta: { transactionId: 'tx-9', state: 'BOOKED' } });
      const user = userEvent.setup();
      renderReview();
      await fits();
      await user.click(saveButton());
      await user.click(await screen.findByRole('button', { name: 'Check' }));
      expect(await screen.findByText('Version 9 by you differs from what you sent. Part of your save may be in it.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Review against version 9' })).toBeInTheDocument();
      expect(screen.queryByText(/likely/)).toBeNull();
      expect(handlers.onSaved).not.toHaveBeenCalled();
      expect(handlers.onChange).not.toHaveBeenCalled();
    });

    it('says when there is no newer version so far, and lets the person save again', async () => {
      const user = userEvent.setup();
      renderReview();
      await fits();
      await user.click(saveButton());
      await user.click(await screen.findByRole('button', { name: 'Check' }));
      expect(await screen.findByText('There is no newer version so far. You can save again.')).toBeInTheDocument();
      expect(saveButton()).not.toHaveAttribute('aria-disabled');
    });

    it('says when somebody else saved a newer version', async () => {
      gateway.loadChanges.mockResolvedValueOnce(NINE_BY_ADA);
      const user = userEvent.setup();
      renderReview();
      await fits();
      await user.click(saveButton());
      await user.click(await screen.findByRole('button', { name: 'Check' }));
      expect(await screen.findByText(`ada saved version 9 at ${clockText(at(5))}, after you opened this one. Your changes are kept.`)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Review against version 9' })).toBeInTheDocument();
    });
  });

  it('says there is nothing to save yet when only changes to redo are left, and lists them', () => {
    renderReview({
      data: LOADED,
      version: { ...VERSION, number: 9, transactionId: 'tx-9' },
      rebased: { data: LOADED, overlapping: [], unplaced: [{ kind: 'changed', path: ['legs', 0, 'm'], before: 'x', after: 'q' }] },
    });
    expect(dialog()).toHaveAccessibleName('Nothing to save yet');
    expect(screen.getByRole('region', { name: 'Redo these in the editor' })).toHaveTextContent('$.legs[0].m "q"');
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
  });

  it('tells about the save that never overwrites', () => {
    renderReview();
    expect(dialog()).toHaveTextContent('If someone saved this entity after you opened it, nothing is overwritten. You are told, and your changes stay here.');
  });

  it('takes a number as a number', async () => {
    const user = userEvent.setup();
    renderReview({ data: { ...(LOADED as object), amount: new ExactNumber('12345678901234567890') } });
    await fits();
    await user.click(saveButton());
    await waitFor(() => expect(gateway.save).toHaveBeenCalled());
    expect(JSON.stringify(gateway.save.mock.calls[0][1])).toContain('"amount":12345678901234567890');
  });
});
