/**
 * LeftSideMenu Component Tests
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { LeftSideMenu } from '../LeftSideMenu';
import { reportUnsavedWork } from '../../auth/unsavedWork';

const storageMock = vi.hoisted(() => ({
  get: vi.fn(() => null as any),
  remove: vi.fn(),
  clear: vi.fn(),
}));

// Mock the storage helper
vi.mock('../../api', () => ({
  HelperStorage: vi.fn().mockImplementation(() => storageMock),
}));

const logoutMock = vi.hoisted(() => vi.fn());
vi.mock('../../auth/session', () => ({ logout: logoutMock }));

const messageMock = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('antd', async (orig) => ({ ...(await orig<typeof import('antd')>()), message: messageMock }));

const navigateMock = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (orig) => ({
  ...(await orig<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}));

// Mock the AppLogo component
vi.mock('../AppLogo', () => ({
  AppLogo: () => <div data-testid="app-logo">Logo</div>,
}));

const renderWithRouter = (
  component: React.ReactElement,
  initialRoute = '/'
) => {
  return render(
    <MemoryRouter initialEntries={[initialRoute]}>{component}</MemoryRouter>
  );
};

describe('LeftSideMenu', () => {
  const mockOnCollapse = vi.fn();

  beforeEach(() => {
    mockOnCollapse.mockClear();
  });

  describe('Rendering', () => {
    it('should render the sidebar', () => {
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />
      );

      const sidebar = container.querySelector('.ant-layout-sider');
      expect(sidebar).toBeInTheDocument();
    });

    it('lists exactly Workflow, Instances, Logout, Version App and Theme', () => {
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />
      );

      const labels = Array.from(container.querySelectorAll('li.ant-menu-item')).map((li) =>
        li.textContent?.replace(/LightDark$/, '').trim(), // the Theme row holds a switch
      );
      expect(labels).toEqual(['Workflow', 'Instances', 'Logout', 'Version App', 'Theme']);
      expect(container.querySelector('.ant-menu-submenu')).toBeNull();
    });

    it('should render menu icons', () => {
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />
      );

      const icons = container.querySelectorAll('.anticon');
      expect(icons.length).toBeGreaterThan(0);
    });

    it('should render collapse trigger button', () => {
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />
      );

      const collapseButton = container.querySelector('.sidebar-collapse-trigger');
      expect(collapseButton).toBeInTheDocument();
    });
  });

  describe('Collapsed State', () => {
    it('should apply collapsed class when collapsed', () => {
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={true} onCollapse={mockOnCollapse} />
      );

      const sidebar = container.querySelector('.ant-layout-sider-collapsed');
      expect(sidebar).toBeInTheDocument();
    });

    it('should have correct width when collapsed', () => {
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={true} onCollapse={mockOnCollapse} />
      );

      const sidebar = container.querySelector('.ant-layout-sider');
      expect(sidebar).toHaveStyle({ width: '80px' });
    });

    it('should have correct width when expanded', () => {
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />
      );

      const sidebar = container.querySelector('.ant-layout-sider');
      expect(sidebar).toHaveStyle({ width: '250px' });
    });

    it('should show menu-collapsed class on menu when collapsed', () => {
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={true} onCollapse={mockOnCollapse} />
      );

      const menu = container.querySelector('.menu-collapsed');
      expect(menu).toBeInTheDocument();
    });

    it('should not show menu-collapsed class when expanded', () => {
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />
      );

      const menu = container.querySelector('.menu-collapsed');
      expect(menu).not.toBeInTheDocument();
    });
  });

  describe('Active Menu Item', () => {
    it.each([
      ['/workflows', 'Workflow'],
      ['/workflow/Order/1/main', 'Workflow'],
      ['/instances/abc', 'Instances'],
    ])('highlights the item for %s', (route, label) => {
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />,
        route,
      );
      const selected = container.querySelectorAll('.ant-menu-item-selected');
      expect(selected).toHaveLength(1);
      expect(selected[0].textContent).toBe(label);
    });

    it('navigates when an item is clicked', async () => {
      navigateMock.mockClear();
      const user = userEvent.setup();
      renderWithRouter(<LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />);
      await user.click(screen.getByText('Instances'));
      expect(navigateMock).toHaveBeenCalledWith('/instances');
    });
  });

  it('shows the version of the web pages, and no other', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithRouter(<LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />);
    await user.click(screen.getByText('Version App'));

    const dialog = await screen.findByRole('dialog');
    const texts = (selector: string) =>
      Array.from(dialog.querySelectorAll(selector)).map((element) => element.textContent);
    expect(texts('h2')).toEqual(['UI']);
    expect(texts('.name')).toEqual(['Version:', 'Build Time:', 'Branch Name:']);
    expect(texts('.value')).toEqual(['1.0.0', expect.stringMatching(/^\d{4}-\d\d-\d\dT/), 'main']);
  });

  describe('Logout Modal', () => {
    it('should open logout modal when clicking logout menu item', async () => {
      const user = userEvent.setup({ delay: null });
      renderWithRouter(
        <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />
      );

      const logoutMenuItem = screen.getByText('Logout');
      await user.click(logoutMenuItem);

      await waitFor(() => {
        expect(screen.getByText('Confirm Logout')).toBeInTheDocument();
        expect(screen.getByText('Do you really want to logout?')).toBeInTheDocument();
      });
    });

    it('says what logging out discards when a page has unsaved changes', async () => {
      const stop = reportUnsavedWork(() => ({ count: 2, json: false, of: 'shipment.1 e1' }));
      const user = userEvent.setup({ delay: null });
      renderWithRouter(<LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />);
      await user.click(screen.getByText('Logout'));
      expect(await screen.findByText('You have 2 unsaved changes to shipment.1 e1. Logging out discards them.')).toBeInTheDocument();
      stop();
    });

    it('lists two pages with changes to the same entity, each once', async () => {
      const work = { count: 1, json: false, of: 'shipment.1 e1' };
      const stopA = reportUnsavedWork(() => work);
      const stopB = reportUnsavedWork(() => ({ ...work, count: 3 }));
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const user = userEvent.setup({ delay: null });
      renderWithRouter(<LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />);
      await user.click(screen.getByText('Logout'));
      expect(await screen.findByText('You have 1 unsaved change to shipment.1 e1. Logging out discards it.')).toBeInTheDocument();
      expect(screen.getByText('You have 3 unsaved changes to shipment.1 e1. Logging out discards them.')).toBeInTheDocument();
      // React says so when two items share a key.
      expect(errors.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false);
      errors.mockRestore();
      stopA();
      stopB();
    });

    it('says nothing of changes when there are none', async () => {
      const user = userEvent.setup({ delay: null });
      renderWithRouter(<LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />);
      await user.click(screen.getByText('Logout'));
      await screen.findByText('Do you really want to logout?');
      expect(screen.queryByText(/unsaved/)).toBeNull();
    });

    it('should show both logout buttons in modal', async () => {
      const user = userEvent.setup({ delay: null });
      renderWithRouter(
        <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />
      );

      const logoutMenuItem = screen.getByText('Logout');
      await user.click(logoutMenuItem);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /^Logout$/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Logout and Clear Data/ })).toBeInTheDocument();
      });
    });
  });

  describe('Logout through the backend', () => {
    beforeEach(() => {
      storageMock.remove.mockReset();
      storageMock.clear.mockReset();
      logoutMock.mockReset();
      messageMock.error.mockReset();
      localStorage.setItem('saas-app-theme', 'light');
    });

    async function openLogoutModal() {
      const user = userEvent.setup();
      renderWithRouter(<LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} />);
      await user.click(screen.getByText('Logout'));
      await screen.findByText('Do you really want to logout?');
      return user;
    }

    it('logs out through the backend and follows its address', async () => {
      logoutMock.mockResolvedValue(undefined);
      const user = await openLogoutModal();
      await user.click(screen.getByRole('button', { name: /^Logout$/ }));
      await waitFor(() => expect(logoutMock).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByText('Do you really want to logout?')).not.toBeVisible());
      expect(storageMock.clear).not.toHaveBeenCalled();
      expect(localStorage.getItem('saas-app-theme')).toBe('light');
    });

    it('"log out and clear data" also clears local storage', async () => {
      logoutMock.mockResolvedValue(undefined);
      const user = await openLogoutModal();
      await user.click(screen.getByRole('button', { name: /Logout and Clear Data/ }));
      await waitFor(() => expect(storageMock.clear).toHaveBeenCalled());
      expect(logoutMock).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem('saas-app-theme')).toBeNull();
    });

    it('says so and stays signed in when logging out fails', async () => {
      logoutMock.mockRejectedValue(new Error('503'));
      const user = await openLogoutModal();
      await user.click(screen.getByRole('button', { name: /Logout and Clear Data/ }));
      await waitFor(() => expect(messageMock.error).toHaveBeenCalledTimes(1));
      expect(messageMock.error.mock.calls[0][0]).toMatch(/still signed in/);
      expect(storageMock.clear).not.toHaveBeenCalled();
      expect(localStorage.getItem('saas-app-theme')).toBe('light');
    });
  });

  describe('On a narrow screen', () => {
    it('is not there while closed', () => {
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} narrow open={false} onClose={vi.fn()} />,
      );
      expect(container.querySelector('.ant-layout-sider')).not.toBeVisible();
      expect(screen.queryByRole('menuitem', { name: /Instances/ })).toBeNull();
    });

    it('opens over the page with full names and no fold button; Escape and the backdrop close it', async () => {
      const onClose = vi.fn();
      const { container } = renderWithRouter(
        <LeftSideMenu collapsed={true} onCollapse={mockOnCollapse} narrow open onClose={onClose} />,
      );
      const sider = container.querySelector('.ant-layout-sider') as HTMLElement;
      expect(sider).toBeVisible();
      expect(sider).toHaveStyle({ width: '250px' });
      expect(container.querySelector('.sidebar-collapse-trigger')).toBeNull();
      expect(screen.getByText('Instances')).toBeVisible();
      // The menu has the focus, so that the keyboard goes on from there.
      await waitFor(() => expect(sider).toContainElement(document.activeElement as HTMLElement));

      await userEvent.keyboard('{Escape}');
      expect(onClose).toHaveBeenCalledTimes(1);
      await userEvent.click(container.querySelector('.saas-left-side-menu__backdrop') as HTMLElement);
      expect(onClose).toHaveBeenCalledTimes(2);
    });

    describe('while open, as a modal', () => {
      const renderOpen = (onClose = vi.fn()) =>
        render(
          <MemoryRouter>
            <button type="button" id="menu-button">Menu</button>
            <button type="button">On the page</button>
            <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} narrow open onClose={onClose} buttonId="menu-button" />
          </MemoryRouter>,
        );

      it('is a modal dialog named Menu', () => {
        renderOpen();
        const dialog = screen.getByRole('dialog', { name: 'Menu' });
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(dialog).toContainElement(screen.getByRole('menu'));
      });

      it('keeps Tab between the menu button and the menu, both ways', async () => {
        renderOpen();
        const dialog = screen.getByRole('dialog', { name: 'Menu' });
        const button = screen.getByRole('button', { name: 'Menu' });
        await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
        for (let i = 0; i < 8; i++) {
          await userEvent.tab();
          const at = document.activeElement as HTMLElement;
          expect(at === button || dialog.contains(at)).toBe(true);
        }
        button.focus();
        await userEvent.tab({ shift: true });
        expect(dialog).toContainElement(document.activeElement as HTMLElement);
        await userEvent.tab();
        expect(button).toHaveFocus();
      });

      it('closes with Escape wherever the focus is', async () => {
        const onClose = vi.fn();
        renderOpen(onClose);
        screen.getByRole('button', { name: 'Menu' }).focus();
        await userEvent.keyboard('{Escape}');
        expect(onClose).toHaveBeenCalledTimes(1);
        (document.activeElement as HTMLElement).blur();
        await userEvent.keyboard('{Escape}');
        expect(onClose).toHaveBeenCalledTimes(2);
      });

      it('leaves Tab and Escape to a dialog opened from it', async () => {
        const onClose = vi.fn();
        render(
          <MemoryRouter>
            <button type="button" id="menu-button">Menu</button>
            <LeftSideMenu collapsed={false} onCollapse={mockOnCollapse} narrow open onClose={onClose} buttonId="menu-button" />
            <div role="dialog" aria-label="Other">
              <button type="button">First</button>
              <button type="button">Second</button>
            </div>
          </MemoryRouter>,
        );
        screen.getByRole('button', { name: 'First' }).focus();
        await userEvent.tab();
        expect(screen.getByRole('button', { name: 'Second' })).toHaveFocus();
        await userEvent.keyboard('{Escape}');
        expect(onClose).not.toHaveBeenCalled();
      });

      it('closes after going to another screen, so that the focus goes back to its button', async () => {
        const onClose = vi.fn();
        renderOpen(onClose);
        await userEvent.click(screen.getByRole('menuitem', { name: /Instances/ }));
        expect(navigateMock).toHaveBeenCalledWith('/instances');
        expect(onClose).toHaveBeenCalledTimes(1);
      });

      it('lets an Escape it took reach no one else', async () => {
        const after = vi.fn();
        const listen = (event: KeyboardEvent) => after(event.defaultPrevented);
        document.addEventListener('keydown', listen);
        renderOpen();
        await userEvent.keyboard('{Escape}');
        expect(after).toHaveBeenCalledWith(true);
        document.removeEventListener('keydown', listen);
      });
    });
  });
});
