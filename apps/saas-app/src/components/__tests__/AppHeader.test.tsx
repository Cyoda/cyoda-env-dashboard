import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@cyoda/ui-lib-react', () => ({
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

  it('calls no processing API from the header', () => {
    // The old header polled through axios, which uses XMLHttpRequest in jsdom.
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    render(
      <MemoryRouter initialEntries={['/processing-ui']}>
        <AppHeader />
      </MemoryRouter>,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
  });
});
