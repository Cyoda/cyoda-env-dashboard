import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

vi.mock('@cyoda/cyoda-sass-react', () => ({
  useAppStore: (selector: (s: any) => unknown) => selector({ isToggledMenu: false, toggleMenu: () => {} }),
}));
vi.mock('../AppHeader', () => ({ AppHeader: () => <div>header</div> }));
vi.mock('../LeftSideMenu', () => ({ LeftSideMenu: () => <div>menu</div> }));

const useSessionMock = vi.hoisted(() => vi.fn());
vi.mock('../../auth/useSession', () => ({ useSession: useSessionMock }));

import { AppLayout } from '../AppLayout';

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

  it('renders the layout and outlet for a signed-in person', () => {
    state({ session: { ...base, person } });
    renderApp();
    expect(screen.getByText('protected child')).toBeInTheDocument();
    expect(screen.getByText('header')).toBeInTheDocument();
  });
});
