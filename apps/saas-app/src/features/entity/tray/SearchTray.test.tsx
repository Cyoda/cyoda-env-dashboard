import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { parseExact } from '../../../api/exactJson';
import { Unstyled } from '../../../components/__tests__/unstyled';
import type { Pick } from '../lib/conditions';
import type { Json } from '../lib/json';

const stats = vi.hoisted(() => ({ countMatching: vi.fn() }));
vi.mock('../../../api/entityStats', () => stats);

import { SearchTray, type SearchTrayProps } from './SearchTray';

const REF = { entityName: 'shipment', modelVersion: 1 };
const MODE: Pick = { path: ['legs', 0, 'mode'], value: 'SEA', fromVersion: 3, list: 'any' };
const TO: Pick = { path: ['legs', 1, 'to'], value: 'JFK', fromVersion: 3, list: 'any' };
const BIG: Pick = { path: ['amount'], value: parseExact('12345678901234567890') as Json, fromVersion: 3, list: 'any' };
const NOWHERE: ReadonlySet<Pick> = new Set();

const handlers = { onState: vi.fn(), onList: vi.fn(), onRemove: vi.fn(), onClear: vi.fn(), onShow: vi.fn() };

function setup(props: Partial<SearchTrayProps> = {}) {
  const all: SearchTrayProps = { picks: [MODE], elsewhere: NOWHERE, modelRef: REF, shownState: 'BOOKED', ...handlers, ...props };
  const view = render(<SearchTray {...all} />, { wrapper: Unstyled });
  return { ...view, again: (more: Partial<SearchTrayProps>) => view.rerender(<SearchTray {...all} {...more} />) };
}

/** A promise settled from the test. */
function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const tray = () => screen.getByRole('region', { name: 'Find entities' });
const count = () => within(tray()).getByRole('status');
const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
const settle = () => act(async () => {});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('SearchTray', () => {
  it('shows each pick as a condition', () => {
    setup({ picks: [MODE, BIG] });
    expect(within(tray()).getByText('$.legs[*].mode = "SEA"')).toBeInTheDocument();
    expect(within(tray()).getByText('$.amount = 12345678901234567890')).toBeInTheDocument();
    expect(screen.queryByText(/from version/)).toBeNull();
  });

  it('says from which version a pick of another version is', () => {
    const unknown = { ...BIG, fromVersion: 0 };
    setup({ picks: [MODE, unknown], elsewhere: new Set([MODE, unknown]) });
    expect(screen.getByText('from version 3')).toBeInTheDocument();
    expect(screen.getByText('from another version')).toBeInTheDocument();
  });

  it('offers in any element and at this position for a field in a list', () => {
    setup({ picks: [MODE, BIG] });
    const where = screen.getAllByRole('combobox', { name: 'Where in the list' });
    expect(where).toHaveLength(1);
    fireEvent.mouseDown(where[0]);
    fireEvent.click(screen.getByTitle('at this position'));
    expect(handlers.onList).toHaveBeenCalledWith([MODE], 'position');
  });

  it('shows picks that read the same as one chip, and acts on all of them', () => {
    const other: Pick = { ...MODE, path: ['legs', 1, 'mode'] };
    setup({ picks: [MODE, other] });
    expect(within(tray()).getAllByText('$.legs[*].mode = "SEA"')).toHaveLength(1);
    expect(screen.queryByText(/different elements/)).toBeNull();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Where in the list' }));
    fireEvent.click(screen.getByTitle('at this position'));
    expect(handlers.onList).toHaveBeenCalledWith([MODE, other], 'position');
    fireEvent.click(screen.getByRole('button', { name: 'Remove $.legs[*].mode = "SEA"' }));
    expect(handlers.onRemove).toHaveBeenCalledWith([MODE, other]);
  });

  it('says that two conditions on one list may be met by different elements', () => {
    const { again } = setup({ picks: [MODE, TO] });
    expect(screen.getByText('These may be met by different elements of legs.')).toBeInTheDocument();
    again({ picks: [MODE, { ...TO, list: 'position' }] });
    expect(screen.queryByText(/different elements/)).toBeNull();
  });

  it('counts the matching entities after a pause, with the condition as sent', async () => {
    stats.countMatching.mockResolvedValue(1204);
    setup({ picks: [BIG] });
    expect(count()).toHaveTextContent('Counting…');
    await wait(299);
    expect(stats.countMatching).not.toHaveBeenCalled();
    await wait(1);
    expect(stats.countMatching).toHaveBeenCalledTimes(1);
    const [ref, condition] = stats.countMatching.mock.calls[0];
    expect(ref).toEqual(REF);
    expect(JSON.stringify(condition)).toContain('"value":12345678901234567890');
    await settle();
    expect(count()).toHaveTextContent('1,204 entities match');
  });

  it('says 1 entity matches', async () => {
    stats.countMatching.mockResolvedValue(1);
    setup();
    await wait(300);
    await settle();
    expect(count()).toHaveTextContent('1 entity matches');
  });

  it('asks once for the same conditions', async () => {
    stats.countMatching.mockResolvedValue(2);
    const { again } = setup();
    await wait(300);
    again({ picks: [{ ...MODE }] });
    await wait(300);
    expect(stats.countMatching).toHaveBeenCalledTimes(1);
  });

  it('drops a count overtaken by newer conditions', async () => {
    const first = later<number>();
    const second = later<number>();
    stats.countMatching.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { again } = setup();
    await wait(300);
    again({ picks: [MODE, BIG] });
    await wait(300);
    expect(stats.countMatching).toHaveBeenCalledTimes(2);
    await act(async () => first.resolve(5));
    expect(count()).toHaveTextContent('Counting…');
    await act(async () => second.resolve(2));
    expect(count()).toHaveTextContent('2 entities match');
  });

  it('says the number is not known after a failure, and Show them stays on', async () => {
    stats.countMatching.mockRejectedValue(new Error('Network Error'));
    setup();
    await wait(300);
    await settle();
    expect(count()).toHaveTextContent('The number is not known.');
    expect(screen.getByRole('button', { name: 'Show them' })).toBeEnabled();
  });

  it('says the number is not known after 10 s without an answer', async () => {
    stats.countMatching.mockReturnValue(new Promise(() => {}));
    setup();
    await wait(300);
    await wait(9_999);
    expect(count()).toHaveTextContent('Counting…');
    await wait(1);
    expect(count()).toHaveTextContent('The number is not known.');
    expect(screen.getByRole('button', { name: 'Show them' })).toBeEnabled();
  });

  it('adds the state of the shown version on request, and removes it', () => {
    const { again } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'and state = BOOKED' }));
    expect(handlers.onState).toHaveBeenCalledWith('BOOKED');
    again({ state: 'BOOKED' });
    expect(screen.queryByRole('button', { name: 'and state = BOOKED' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove state = BOOKED' }));
    expect(handlers.onState).toHaveBeenCalledWith(undefined);
  });

  it('hands the focus to the state condition once added: the button that added it goes', () => {
    const { again } = setup();
    const add = screen.getByRole('button', { name: 'and state = BOOKED' });
    add.focus();
    fireEvent.click(add);
    again({ state: 'BOOKED' });
    expect(screen.getByRole('button', { name: 'Remove state = BOOKED' })).toHaveFocus();
  });

  it('a state that does not come takes no focus later', () => {
    const { again } = setup({ picks: [MODE, BIG] });
    fireEvent.click(screen.getByRole('button', { name: 'and state = BOOKED' }));
    // The parent did not add it.
    again({ picks: [MODE, BIG] });
    const clear = screen.getByRole('button', { name: 'Clear' });
    clear.focus();
    again({ picks: [MODE, BIG], state: 'BOOKED' });
    expect(clear).toHaveFocus();
  });

  it('removes a pick, and clears them all', () => {
    setup({ picks: [MODE, BIG] });
    fireEvent.click(screen.getByRole('button', { name: 'Remove $.amount = 12345678901234567890' }));
    expect(handlers.onRemove).toHaveBeenCalledWith([BIG]);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(handlers.onClear).toHaveBeenCalled();
  });

  it('keeps the focus in the tray when a pick goes', () => {
    const { again } = setup({ picks: [MODE, BIG] });
    const remove = screen.getByRole('button', { name: 'Remove $.legs[*].mode = "SEA"' });
    remove.focus();
    fireEvent.click(remove);
    again({ picks: [BIG] });
    expect(screen.getByRole('button', { name: 'Remove $.amount = 12345678901234567890' })).toHaveFocus();
  });

  it('shows them with the conditions, the state and the fields', () => {
    setup({ picks: [MODE, BIG], state: 'BOOKED' });
    fireEvent.click(screen.getByRole('button', { name: 'Show them' }));
    const request = handlers.onShow.mock.calls[0][0];
    expect(request.modelRef).toBe(REF);
    expect(request.conditions.map((c: { text: string }) => c.text)).toEqual([
      '$.legs[*].mode = "SEA"',
      '$.amount = 12345678901234567890',
      'state = BOOKED',
    ]);
    expect(request.columns).toEqual(['$.legs[*].mode', '$.amount']);
  });
});
