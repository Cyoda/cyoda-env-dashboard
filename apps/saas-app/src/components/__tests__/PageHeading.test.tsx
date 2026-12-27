import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { PageHeading } from '../PageHeading';
import { allowRouterRequests } from './dataRouter';

allowRouterRequests();

let showLate: () => void;
const Late = () => {
  const [there, setThere] = useState(false);
  showLate = () => setThere(true);
  return there ? <PageHeading title="Late">Late</PageHeading> : <p>loading</p>;
};

function setup(at = '/a') {
  const router = createMemoryRouter(
    [
      { path: '/a', element: <PageHeading title="A">Page A</PageHeading> },
      { path: '/b', element: <PageHeading title="B">Page B</PageHeading> },
      { path: '/late', element: <Late /> },
    ],
    { initialEntries: [at] },
  );
  render(
    <>
      <input aria-label="elsewhere" />
      <div role="dialog"><button type="button">in dialog</button></div>
      <button type="button">button</button>
      <RouterProvider router={router} />
    </>,
  );
  const go = (to: string | number, replace = false) => act(async () => void (await (typeof to === 'number' ? router.navigate(to) : router.navigate(to, { replace }))));
  return { go };
}
const heading = (name: string) => screen.getByRole('heading', { level: 1, name });

describe('PageHeading', () => {
  beforeEach(() => {
    document.title = 'Cyoda';
  });
  afterEach(() => {
    document.title = '';
  });

  it('gives the browser tab its title, and takes it back when it goes', async () => {
    const { go } = setup();
    expect(document.title).toBe('A');
    await go('/b');
    expect(document.title).toBe('B');
    await go('/late');
    expect(document.title).toBe('Cyoda');
  });

  it('takes the focus after a move to another page', async () => {
    const { go } = setup();
    expect(heading('Page A')).not.toHaveFocus();
    screen.getByRole('button', { name: 'button' }).focus();
    await go('/b');
    expect(heading('Page B')).toHaveFocus();
  });

  it('takes it also when it first shows after a load', async () => {
    const { go } = setup();
    await go('/late');
    act(() => showLate());
    expect(heading('Late')).toHaveFocus();
  });

  it('leaves the focus alone after Back, a replaced address and a change of the query', async () => {
    const { go } = setup();
    await go('/b', true);
    expect(heading('Page B')).not.toHaveFocus();
    await go('/a');
    screen.getByRole('button', { name: 'button' }).focus();
    await go('/a?x=1');
    expect(screen.getByRole('button', { name: 'button' })).toHaveFocus();
    await go('/b');
    screen.getByRole('button', { name: 'button' }).focus();
    await go(-1);
    expect(screen.getByRole('button', { name: 'button' })).toHaveFocus();
  });

  it.each([
    ['a text field', () => screen.getByRole('textbox')],
    ['a dialog', () => screen.getByRole('button', { name: 'in dialog' })],
  ])('does not take it from %s', async (_, where) => {
    const { go } = setup();
    where().focus();
    await go('/b');
    expect(where()).toHaveFocus();
  });
});
