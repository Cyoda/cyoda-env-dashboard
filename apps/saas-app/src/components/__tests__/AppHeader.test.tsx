import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../AppLogo', () => ({
  AppLogo: () => <div>logo</div>,
}));
const session = vi.hoisted(() => ({
  value: {
    session: {
      environmentName: 'sandbox',
      provider: { displayName: 'Zitadel' },
      person: { id: '2871', displayName: 'Ada' },
    },
    isLoading: false,
    isError: false,
    refetch: () => {},
  },
}));
vi.mock('../../auth/useSession', () => ({ useSession: () => session.value }));

import { AppHeader } from '../AppHeader';

describe('AppHeader', () => {
  afterEach(() => vi.restoreAllMocks());


  it("shows the environment name and the person's name", () => {
    render(
      <MemoryRouter>
        <AppHeader />
      </MemoryRouter>,
    );
    expect(screen.getByText('sandbox')).toBeInTheDocument();
    expect(screen.getByText('Ada')).toBeInTheDocument();
  });

  it('has no Business/Technical switch', () => {
    render(
      <MemoryRouter>
        <AppHeader />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/business|technical|entity switch/i)).toBeNull();
  });

  it('makes no calls of its own', () => {
    // axios uses XMLHttpRequest in jsdom.
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    render(
      <MemoryRouter initialEntries={['/workflows']}>
        <AppHeader />
      </MemoryRouter>,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
  });
});
