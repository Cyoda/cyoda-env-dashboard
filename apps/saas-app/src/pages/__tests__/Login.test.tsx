import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { SessionInfo } from '../../auth/session';

const sessionState = vi.hoisted(() => ({
  value: {
    session: undefined as unknown,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  },
}));
const useSessionMock = vi.hoisted(() => vi.fn());
vi.mock('../../auth/useSession', () => ({ useSession: useSessionMock }));

const startLogin = vi.hoisted(() => vi.fn());
vi.mock('../../auth/session', async (orig) => ({
  ...(await orig<typeof import('../../auth/session')>()),
  startLogin,
}));

import Login from '../Login';

const signedOut: SessionInfo = { environmentName: 'sandbox', provider: { displayName: 'Zitadel' } };

function setSession(patch: Partial<typeof sessionState.value>) {
  sessionState.value = { ...sessionState.value, ...patch };
}

function renderLogin(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/login${search}`]}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<div>went to the app</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Login page', () => {
  beforeEach(() => {
    startLogin.mockReset();
    sessionState.value = { session: signedOut, isLoading: false, isError: false, refetch: vi.fn() };
    // One stable object per test: a new object per call would re-render endlessly.
    useSessionMock.mockImplementation(() => sessionState.value);
  });

  it('asks for a fresh session when it opens', () => {
    renderLogin();
    expect(useSessionMock).toHaveBeenCalledWith({ fresh: true });
  });

  it('names the provider on the only button', () => {
    renderLogin();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Login with Zitadel' })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Username')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Password')).not.toBeInTheDocument();
  });

  it('shows the environment name', () => {
    renderLogin();
    expect(screen.getByText('sandbox')).toBeInTheDocument();
  });

  it.each([
    ['not-authorized', "You're signed in, but you don't have access to this dashboard."],
    ['provider-unavailable', "The sign-in service can't be reached. Try again in a few minutes."],
    ['sign-in-failed', "Sign-in didn't complete. Please try again."],
    ['expired', 'Your session has ended. Please sign in again.'],
  ])('explains %s', (reason, text) => {
    renderLogin(`?reason=${reason}`);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it.each(['nonsense', 'toString', '__proto__'])('ignores an unknown reason (%s)', (reason) => {
    renderLogin(`?reason=${reason}`);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Login with Zitadel' })).toBeInTheDocument();
  });

  it('passes returnTo on to the backend', async () => {
    renderLogin(`?returnTo=${encodeURIComponent('/instances?x=1')}`);
    await userEvent.click(screen.getByRole('button', { name: 'Login with Zitadel' }));
    expect(startLogin).toHaveBeenCalledWith('/instances?x=1');
  });

  it('offers to sign in as someone else after a refusal, and keeps returnTo', async () => {
    renderLogin(`?reason=not-authorized&returnTo=${encodeURIComponent('/instances?x=1')}`);
    expect(screen.queryByRole('button', { name: 'Login with Zitadel' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in as someone else' }));
    expect(startLogin).toHaveBeenCalledWith('/instances?x=1', true);
  });

  it.each(['provider-unavailable', 'sign-in-failed', 'expired', 'nonsense', ''])(
    'keeps the plain button for reason %j',
    async (reason) => {
      renderLogin(reason ? `?reason=${reason}&returnTo=%2Fx` : '?returnTo=%2Fx');
      expect(screen.queryByRole('button', { name: 'Sign in as someone else' })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Login with Zitadel' }));
      expect(startLogin).toHaveBeenCalledWith('/x');
    },
  );

  it.each(['//evil.example', '/\\evil.example', 'https://evil.example', '/%09/x', '/\t/evil.example'])(
    'does not pass on the unsafe returnTo %j',
    async (returnTo) => {
      renderLogin(`?returnTo=${encodeURIComponent(returnTo)}`);
      await userEvent.click(screen.getByRole('button', { name: 'Login with Zitadel' }));
      expect(startLogin).toHaveBeenCalledTimes(1);
      const passed = startLogin.mock.calls[0][0];
      // %09 stays encoded text, which is a harmless path; everything else is dropped.
      expect(passed === undefined || passed === returnTo).toBe(true);
      if (returnTo !== '/%09/x') expect(passed).toBeUndefined();
    },
  );

  it('goes straight in when already signed in', () => {
    setSession({ session: { ...signedOut, person: { id: '1', displayName: 'Ada' } } });
    renderLogin();
    expect(screen.getByText('went to the app')).toBeInTheDocument();
  });

  it('goes to returnTo when already signed in', () => {
    setSession({ session: { ...signedOut, person: { id: '1', displayName: 'Ada' } } });
    render(
      <MemoryRouter initialEntries={[`/login?returnTo=${encodeURIComponent('/instances?x=1')}`]}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/instances" element={<div>instances page</div>} />
          <Route path="*" element={<div>went to the app</div>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('instances page')).toBeInTheDocument();
  });

  it('does not act on an old answer while it asks again', () => {
    setSession({ session: { ...signedOut, person: { id: '1', displayName: 'Ada' } }, isLoading: true });
    renderLogin();
    expect(screen.queryByText('went to the app')).not.toBeInTheDocument();
  });

  it('offers to try again when the dashboard cannot be reached', async () => {
    const refetch = vi.fn();
    setSession({ session: undefined, isError: true, refetch });
    renderLogin();
    expect(screen.getByText("The dashboard can't be reached.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
