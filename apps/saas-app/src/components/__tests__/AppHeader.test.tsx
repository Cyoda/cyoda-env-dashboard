import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@cyoda/ui-lib-react', () => ({
  EntityTypeSwitch: () => <div>entity switch</div>,
  AppLogo: () => <div>logo</div>,
}));
vi.mock('@cyoda/processing-manager-react', () => {
  const stats = { data: undefined, refetch: vi.fn() };
  return {
    LiveUpdateToggle: () => null,
    ProxyModeToggle: () => null,
    useClusterStats: () => stats,
    useAppStore: () => false,
  };
});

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
  it("shows the environment name and the person's name", () => {
    render(
      <MemoryRouter>
        <AppHeader />
      </MemoryRouter>,
    );
    expect(screen.getByText('sandbox')).toBeInTheDocument();
    expect(screen.getByText('Ada')).toBeInTheDocument();
  });
});
