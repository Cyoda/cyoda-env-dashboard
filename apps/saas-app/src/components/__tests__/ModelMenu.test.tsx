import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { placeOf } from '../../addresses';
import { ModelMenu } from '../ModelMenu';

const list = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../../api/queries', () => ({ useEntityModelList: () => list.value }));

const item = (modelName: string, modelVersion: number) => ({ id: `${modelName}${modelVersion}`, modelName, modelVersion, currentState: 'LOCKED' });
const loadedList = (data: unknown[]) => ({ data, isError: false, refetch: vi.fn() });

let at: ReturnType<typeof useLocation> & { how: string };
function Bar() {
  const location = useLocation();
  at = { ...location, how: useNavigationType() };
  return <ModelMenu place={placeOf(location.pathname)} />;
}

function setup(entry: string | { pathname: string; search?: string; state?: unknown } = '/models/Order/1/entities') {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Bar />
      <button type="button">elsewhere</button>
    </MemoryRouter>,
  );
  return user;
}
const button = (name = 'Model: Order 1') => screen.getByRole('button', { name });
const box = () => screen.getByRole('combobox', { name: 'Filter models' });
const options = () => screen.queryAllByRole('option').map((o) => o.getAttribute('aria-label'));
const active = () => document.getElementById(box().getAttribute('aria-activedescendant') ?? '')?.getAttribute('aria-label');

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  list.value = loadedList([item('Order', 1), item('Customer', 1), item('Order', 2)]);
});

describe('ModelMenu', () => {
  it('names the model of the address, and asks for one where there is none', () => {
    setup('/models');
    expect(button('Choose a model')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('opens the list by name, the newest version first, with the focus in its filter', async () => {
    const user = setup();
    await user.click(button());
    expect(button()).toHaveAttribute('aria-expanded', 'true');
    expect(box()).toHaveFocus();
    expect(options()).toEqual(['Customer version 1', 'Order version 2', 'Order version 1']);
    expect(screen.getByRole('option', { name: 'Order version 1' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('option', { selected: true })).toHaveLength(1);
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Customer', 'Order']);
    expect(screen.getByRole('link', { name: 'All models' })).toHaveAttribute('href', '/models');
  });

  it('goes through the versions with the keys, and shows the one it is at', async () => {
    const user = setup();
    await user.click(button());
    const seen: (string | null | undefined)[] = [];
    for (const key of ['{Home}', '{ArrowDown}', '{ArrowDown}', '{ArrowDown}', '{ArrowUp}', '{End}']) {
      await user.keyboard(key);
      seen.push(active());
    }
    const [c, o2, o1] = ['Customer version 1', 'Order version 2', 'Order version 1'];
    expect(seen).toEqual([c, o2, o1, c, o1, o1]);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    await user.keyboard('{Home}{Enter}');
    expect(at.pathname).toBe('/models/Customer/1/entities');
    expect(screen.queryByRole('listbox')).toBeNull();
    // Not in the filter any more, so that the heading of the page can take the focus.
    expect(button('Model: Customer 1')).toHaveFocus();
  });

  it('Enter after typing a name chooses its newest version', async () => {
    const user = setup('/models');
    await user.click(button('Choose a model'));
    await user.keyboard(' ord{Enter}');
    expect(at.pathname).toBe('/models/Order/2/entities');
  });

  it('Escape closes it and gives the focus back, and reaches no one else', async () => {
    const user = setup();
    const after = vi.fn();
    window.addEventListener('keydown', after);
    await user.click(button());
    await user.keyboard('{Escape}');
    window.removeEventListener('keydown', after);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(button()).toHaveFocus();
    expect(after).not.toHaveBeenCalled();
  });

  it('closes with a click beside it, and when Tab leaves it', async () => {
    const user = setup();
    await user.click(button());
    await user.click(screen.getByRole('button', { name: 'elsewhere' }));
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.click(button());
    await user.tab();
    expect(screen.getByRole('link', { name: 'All models' })).toHaveFocus();
    await user.tab();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'elsewhere' })).toHaveFocus();
  });

  it.each([
    ['/models/A/1/schema', '/models/Order/2/schema'],
    ['/models/A/1/workflows/flow', '/models/Order/2/workflows'],
    ['/models/A/1/workflows', '/models/Order/2/workflows'],
    ['/models/A/1/entities/e1', '/models/Order/2/entities'],
    ['/models/A/1/entities', '/models/Order/2/entities'],
    ['/models', '/models/Order/2/entities'],
    ['/entities/e1', '/models/Order/2/entities'],
  ])('from %s a model leads to %s, with nothing of the page before', async (pathname, to) => {
    const user = setup({ pathname, search: '?page=2', state: { find: '{}' } });
    await user.click(screen.getAllByRole('button')[0]);
    await user.click(screen.getByRole('option', { name: 'Order version 2' }));
    expect(at).toMatchObject({ pathname: to, search: '', state: null, how: 'PUSH' });
  });

  it('draws 100 names of many, and says how many more there are', async () => {
    list.value = loadedList(Array.from({ length: 300 }, (_, i) => item(`M${String(i).padStart(3, '0')}`, 1)));
    const user = setup();
    await user.click(button());
    expect(screen.getAllByRole('group')).toHaveLength(100);
    expect(screen.getByText('200 more. Type a part of the name.')).toBeInTheDocument();
    fireEvent.change(box(), { target: { value: 'm299' } });
    expect(options()).toEqual(['M299 version 1']);
    expect(screen.queryByText(/more\. Type/)).toBeNull();
    fireEvent.change(box(), { target: { value: 'zz' } });
    expect(screen.getByRole('status')).toHaveTextContent('No model has that name.');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(at.pathname).toBe('/models/Order/1/entities');
  });

  it('draws the present model too when it is not among the first 100, and starts there', async () => {
    list.value = loadedList(Array.from({ length: 300 }, (_, i) => item(`M${String(i).padStart(3, '0')}`, 1)));
    const user = setup('/models/M250/1/entities');
    await user.click(button('Model: M250 1'));
    expect(screen.getAllByRole('group')).toHaveLength(101);
    expect(screen.getByRole('option', { selected: true })).toHaveAccessibleName('M250 version 1');
    expect(active()).toBe('M250 version 1');
    expect(screen.getByText('199 more. Type a part of the name.')).toBeInTheDocument();
  });

  it('says when the list could not be loaded, and tries again', async () => {
    const refetch = vi.fn();
    list.value = { data: undefined, isError: true, refetch };
    const user = setup();
    await user.click(button());
    expect(screen.getByText('The models could not be loaded.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('closes when All models is chosen', async () => {
    const user = setup();
    await user.click(button());
    await user.click(screen.getByRole('link', { name: 'All models' }));
    expect(at.pathname).toBe('/models');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });
});
