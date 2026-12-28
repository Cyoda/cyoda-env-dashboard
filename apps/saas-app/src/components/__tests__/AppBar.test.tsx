import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { App } from 'antd';
import { placeOf } from '../../addresses';
import { useThemeStore } from '../../stores/themeStore';
import { Unstyled } from './unstyled';

const session = vi.hoisted(() => ({ environmentName: 'sandbox', provider: { displayName: 'P' }, person: { id: '1', displayName: 'Ada' } }));
vi.mock('../../auth/useSession', () => ({ useSession: () => ({ session }) }));
vi.mock('../LogoutDialog', () => ({ LogoutDialog: ({ open }: { open: boolean }) => (open ? <p>logout dialog</p> : null) }));

import { AppBar } from '../AppBar';
import { EntityIdBox } from '../EntityIdBox';
import { ModelTabs } from '../ModelTabs';

let at: ReturnType<typeof useLocation>;
let go: ReturnType<typeof useNavigate>;
function Spy() {
  at = useLocation();
  go = useNavigate();
  return null;
}
function setup(ui: React.ReactNode, entry: string | { pathname: string; state: unknown } = '/models') {
  const user = userEvent.setup();
  render(<App><MemoryRouter initialEntries={[entry]}>{ui}<Spy /></MemoryRouter></App>, { wrapper: Unstyled });
  return user;
}

describe('ModelTabs', () => {
  it.each([
    ['/models/Order/1/schema', 'Schema'],
    ['/models/Order/1/workflows', 'Workflows'],
    ['/models/Order/1/workflows/flow', 'Workflows'],
    ['/models/Order/1/entities', 'Entities'],
    ['/models/Order/1/entities/e1', 'Entities'],
  ])('at %s the present view is %s', (pathname, present) => {
    setup(<ModelTabs place={placeOf(pathname)} />);
    expect(screen.getByRole('navigation', { name: 'Views of the model' })).toBeInTheDocument();
    const links = screen.getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Schema', '/models/Order/1/schema'],
      ['Workflows', '/models/Order/1/workflows'],
      ['Entities', '/models/Order/1/entities'],
    ]);
    expect(links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent)).toEqual([present]);
  });

  it('is not there without a model', () => {
    setup(<ModelTabs place={placeOf('/entities/e1')} />);
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('leads to the plain list, not to the search shown', async () => {
    const pathname = '/models/Order/1/entities';
    const user = setup(<ModelTabs place={placeOf(pathname)} />, { pathname, state: { find: '{}' } });
    await user.click(screen.getByRole('link', { name: 'Entities' }));
    expect(at.state).toBeNull();
  });
});

describe('EntityIdBox', () => {
  const ID = '3F8A1C52-7B0E-4D19-9C4E-5A2D8E61B7F0';
  const box = () => screen.getByRole('textbox', { name: 'Paste an entity ID' });

  it('goes to the entity of an id, however it was copied, and leaves the box', async () => {
    const user = setup(<EntityIdBox />);
    expect(box()).toHaveAttribute('placeholder', 'Paste an entity ID');
    await user.click(box());
    await user.paste(`  ${ID}\n`);
    await user.keyboard('{Enter}');
    expect(at.pathname).toBe(`/entities/${ID.toLowerCase()}`);
    expect(box()).toHaveValue('');
    expect(box()).not.toHaveFocus();
  });

  it('leaves the focus on its button, where it comes back to when the page is not left', async () => {
    const user = setup(<EntityIdBox />, `/entities/${ID.toLowerCase()}`);
    await user.type(box(), `${ID}{Enter}`);
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  it('has a button while it has text', async () => {
    const user = setup(<EntityIdBox />);
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
    await user.type(box(), ID);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(at.pathname).toBe(`/entities/${ID.toLowerCase()}`);
  });

  it.each(['Order-1', `${ID}0`, 'a/../b'])('goes nowhere with %s, and says why until something is typed', async (text) => {
    const user = setup(<EntityIdBox />);
    await user.type(box(), `${text}{Enter}`);
    expect(at.pathname).toBe('/models');
    expect(screen.getByRole('alert')).toHaveTextContent('That is not an entity ID');
    expect(box()).toHaveAccessibleDescription('That is not an entity ID');
    expect(box()).toBeInvalid();
    expect(box()).toHaveValue(text);
    expect(box()).toHaveFocus();
    await user.type(box(), 'x');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(box()).toBeValid();
  });

  it('does nothing when it is empty', async () => {
    const user = setup(<EntityIdBox />);
    await user.type(box(), ' {Enter}');
    expect(at.pathname).toBe('/models');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the text until the page is another one', async () => {
    const user = setup(<EntityIdBox />);
    await user.type(box(), 'abc');
    act(() => go('/models?x=1'));
    await waitFor(() => expect(at.search).toBe('?x=1'));
    expect(box()).toHaveValue('abc');
    act(() => go('/models/Order/1/entities'));
    await waitFor(() => expect(box()).toHaveValue(''));
  });
});

describe('PersonMenu in the bar', () => {
  beforeEach(() => useThemeStore.setState({ mode: 'dark' }));
  afterEach(() => vi.unstubAllEnvs());
  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Ada' }));
    return screen.findByRole('menu');
  };

  it('has the environment, the other theme, the version and Log out', async () => {
    const user = setup(<AppBar />);
    const menu = await open(user);
    expect(menu).toHaveTextContent(/^sandbox/);
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Light theme', 'Version', 'Log out']);
    await user.click(screen.getByRole('menuitem', { name: 'Light theme' }));
    expect(useThemeStore.getState().mode).toBe('light');
    await open(user);
    expect(await screen.findByRole('menuitem', { name: 'Dark theme' })).toBeInTheDocument();
  });

  it('keeps Escape to itself while it is open', async () => {
    const user = setup(<AppBar />);
    const taken: boolean[] = [];
    const page = (event: KeyboardEvent) => taken.push(event.defaultPrevented);
    document.addEventListener('keydown', page);
    await open(user);
    await user.keyboard('{Escape}');
    // jsdom does not close it by Escape; the browser test sees that it does.
    await user.click(screen.getByRole('menuitem', { name: 'Light theme' }));
    await user.keyboard('{Escape}');
    document.removeEventListener('keydown', page);
    expect(taken).toEqual([true, false]);
  });

  const versionRows = async () => {
    const user = setup(<AppBar />);
    await open(user);
    await user.click(screen.getByRole('menuitem', { name: 'Version' }));
    const dialog = await screen.findByRole('dialog');
    const texts = (selector: string) => Array.from(dialog.querySelectorAll(selector)).map((element) => element.textContent);
    return { names: texts('.name'), values: texts('.value') };
  };

  it('says it is a development build when the build gave no version', async () => {
    vi.stubEnv('VITE_APP_UI_VERSION', '');
    vi.stubEnv('VITE_APP_UI_BUILD_TIME', '');
    vi.stubEnv('VITE_APP_UI_COMMIT', '');
    expect(await versionRows()).toEqual({ names: ['Version:'], values: ['development build'] });
  });

  it('shows the version, build time and commit of the build', async () => {
    vi.stubEnv('VITE_APP_UI_VERSION', '0.1.0');
    vi.stubEnv('VITE_APP_UI_BUILD_TIME', '2026-12-27T10:00:00Z');
    vi.stubEnv('VITE_APP_UI_COMMIT', 'a1b2c3d');
    expect(await versionRows()).toEqual({
      names: ['Version:', 'Build Time:', 'Commit:'],
      values: ['0.1.0', '2026-12-27T10:00:00Z', 'a1b2c3d'],
    });
  });

  it('asks before it logs out', async () => {
    const user = setup(<AppBar />);
    await open(user);
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));
    expect(screen.getByText('logout dialog')).toBeInTheDocument();
  });
});

describe('AppBar', () => {
  it('has its parts in order, and reads nothing by itself', () => {
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    setup(
      // A query client is only needed once the list of models is opened.
      <AppBar />,
      '/models/Order/1/entities',
    );
    const names = Array.from(document.querySelectorAll('header a, header button, header input')).map((el) => el.getAttribute('aria-label') ?? el.textContent);
    expect(names).toEqual(['Cyoda, all models', 'Model: Order 1', 'Schema', 'Workflows', 'Entities', 'Paste an entity ID', 'Ada']);
    expect(screen.getByRole('link', { name: 'Cyoda, all models' })).toHaveAttribute('href', '/models');
    expect(screen.getByText('sandbox')).toHaveAttribute('title', 'sandbox');
    expect(xhrOpen).not.toHaveBeenCalled();
    xhrOpen.mockRestore();
  });
});
