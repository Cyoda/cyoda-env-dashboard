import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

vi.mock('../../stores/appStore', () => ({
  useAppStore: (selector: (s: any) => unknown) => selector({ isToggledMenu: false, toggleMenu: () => {} }),
}));
vi.mock('../AppHeader', () => ({
  MENU_BUTTON_ID: 'app-menu-button',
  AppHeader: (p: { menu?: { open: boolean; onToggle(): void } }) => (
    <div>
      header
      {p.menu && (
        <button type="button" aria-expanded={p.menu.open} onClick={p.menu.onToggle}>
          Menu
        </button>
      )}
    </div>
  ),
}));
vi.mock('../LeftSideMenu', () => ({
  LeftSideMenu: (p: { narrow?: boolean; open?: boolean; collapsed: boolean; onClose?(): void }) => (
    <div data-testid="menu" data-narrow={String(!!p.narrow)} data-open={String(!!p.open)} data-collapsed={String(p.collapsed)}>
      menu
      {p.onClose && <button type="button" onClick={p.onClose}>Close menu</button>}
    </div>
  ),
}));

const useSessionMock = vi.hoisted(() => vi.fn());
vi.mock('../../auth/useSession', () => ({ useSession: useSessionMock }));

import { AppLayout } from '../AppLayout';
import { fakeWidth } from './narrowScreen';

const child = vi.fn(() => <div>protected child</div>);
const Child = () => child();

const LoginPage = () => {
  const location = useLocation();
  return <div>login page {location.search}</div>;
};

const person = { id: '1', displayName: 'Ada' };
const base = { environmentName: 'sandbox', provider: { displayName: 'Zitadel' } };
const state = (patch: object) => {
  const value = { session: undefined, isLoading: false, isError: false, refetch: vi.fn(), ...patch };
  useSessionMock.mockImplementation(() => value);
};

function renderApp() {
  return render(
    <MemoryRouter initialEntries={['/workflows?tab=2']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<AppLayout />}>
          <Route path="workflows" element={<Child />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('AppLayout guard', () => {
  beforeEach(() => {
    child.mockClear();
  });

  it('renders no screen, and calls no API, before the session is known or without one', () => {
    state({ isLoading: true });
    const { unmount } = renderApp();
    expect(child).not.toHaveBeenCalled();
    expect(screen.queryByText('header')).not.toBeInTheDocument();
    unmount();

    state({ session: { ...base } });
    renderApp();
    expect(child).not.toHaveBeenCalled();
    expect(screen.queryByText('header')).not.toBeInTheDocument();
  });

  it('sends a signed-out person to /login with the address they asked for', () => {
    state({ session: { ...base } });
    renderApp();
    expect(
      screen.getByText(`login page ?returnTo=${encodeURIComponent('/workflows?tab=2').replace(/%20/g, '+')}`),
    ).toBeInTheDocument();
  });

  it('sends the person to /login when the dashboard cannot be reached', () => {
    state({ isError: true });
    renderApp();
    expect(screen.getByText(/^login page/)).toBeInTheDocument();
    expect(child).not.toHaveBeenCalled();
  });

  it('keeps the person on the page, with no screen, when the session cannot be confirmed', async () => {
    const refetch = vi.fn();
    state({ session: { ...base, status: 'unconfirmed' }, refetch });
    renderApp();
    expect(screen.getByText("Your access can't be confirmed right now. Try again in a moment.")).toBeInTheDocument();
    expect(screen.queryByText(/^login page/)).not.toBeInTheDocument();
    expect(child).not.toHaveBeenCalled();
    expect(screen.queryByText('header')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('renders the layout and outlet for a signed-in person', () => {
    state({ session: { ...base, person } });
    renderApp();
    expect(screen.getByText('protected child')).toBeInTheDocument();
    expect(screen.getByText('header')).toBeInTheDocument();
  });
});

describe('AppLayout on narrow screens', () => {
  const content = () => screen.getByText('protected child').closest('.ant-layout') as HTMLElement;

  it('keeps the menu beside the page from 768 px on, without a menu button', () => {
    const restore = fakeWidth(1100);
    state({ session: { ...base, person } });
    renderApp();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    expect(screen.getByTestId('menu')).toHaveAttribute('data-narrow', 'false');
    expect(content()).toHaveStyle({ marginLeft: '250px' });
    restore();
  });

  it('below 768 px gives the page the whole width; the menu button opens and closes the menu', async () => {
    const restore = fakeWidth(390);
    state({ session: { ...base, person } });
    renderApp();
    const menu = screen.getByTestId('menu');
    expect(menu).toHaveAttribute('data-narrow', 'true');
    expect(menu).toHaveAttribute('data-open', 'false');
    // Folding is for wide screens: the narrow menu shows its names.
    expect(menu).toHaveAttribute('data-collapsed', 'false');
    expect(content()).toHaveStyle({ marginLeft: '0px' });

    const button = screen.getByRole('button', { name: 'Menu' });
    await userEvent.click(button);
    expect(menu).toHaveAttribute('data-open', 'true');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    // While the menu is open, the page under it cannot be reached.
    expect(content()).toHaveAttribute('inert');
    await userEvent.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(menu).toHaveAttribute('data-open', 'false');
    expect(content()).not.toHaveAttribute('inert');
    restore();
  });
});
