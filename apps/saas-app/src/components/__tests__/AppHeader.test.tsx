import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

  it('has no menu button unless given one', () => {
    render(<MemoryRouter><AppHeader /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
  });

  it('shows a named menu button that says whether the menu is open', async () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <MemoryRouter><AppHeader menu={{ open: false, controls: 'm', onToggle }} /></MemoryRouter>,
    );
    const button = screen.getByRole('button', { name: 'Menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAttribute('aria-controls', 'm');
    await userEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(screen.getByText('sandbox').closest('[inert]')).toBeNull();
    rerender(<MemoryRouter><AppHeader menu={{ open: true, controls: 'm', onToggle }} /></MemoryRouter>);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    // Only the button stays reachable while the menu is open.
    expect(screen.getByText('sandbox').closest('[inert]')).not.toBeNull();
    expect(screen.getByText('logo').closest('[inert]')).not.toBeNull();
    expect(button.closest('[inert]')).toBeNull();
  });
});
