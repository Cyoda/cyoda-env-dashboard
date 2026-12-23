import React, { useEffect, useRef, useState } from 'react';
import { Layout, Menu, Modal, Button, Tooltip, Switch, message } from 'antd';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  LogoutOutlined,
  InfoCircleOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  ProjectOutlined,
  AppstoreOutlined,
  BulbOutlined,
} from '@ant-design/icons';
import type { MenuProps } from 'antd';
import { HelperStorage } from '../api';
import { AppLogo } from './AppLogo';
import { useThemeStore } from '../stores/themeStore';
import { logout } from '../auth/session';
import { unsavedWork, unsavedWorkText, type UnsavedWork } from '../auth/unsavedWork';
import './LeftSideMenu.scss';

const { Sider } = Layout;
const helperStorage = new HelperStorage();

type MenuItem = Required<MenuProps>['items'][number];

interface LeftSideMenuProps {
  collapsed: boolean;
  onCollapse: (collapsed: boolean) => void;
  id?: string;
  /** Below 768 px: the menu is shown only while open, over the page, and Escape or a click beside it closes it. */
  narrow?: boolean;
  open?: boolean;
  onClose?: () => void;
  /** The button that opens the narrow menu: with the menu, the only place Tab goes while it is open. */
  buttonId?: string;
}

/** What Tab can reach. */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]';

function tabStops(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0);
}

export const LeftSideMenu: React.FC<LeftSideMenuProps> = ({ collapsed: folded, onCollapse, id, narrow = false, open = false, onClose, buttonId }) => {
  // Folding is for wide screens: on a narrow one the open menu shows its names.
  const collapsed = !narrow && folded;
  const shown = !narrow || open;
  const siderRef = useRef<HTMLDivElement>(null);
  // Opened on a narrow screen, the menu takes the focus, so that the keyboard goes on in it.
  useEffect(() => {
    if (narrow && open) siderRef.current?.querySelector<HTMLElement>('[role="menu"]')?.focus();
  }, [narrow, open]);

  // Open on a narrow screen, the menu is modal: Escape anywhere closes it, and Tab goes round
  // the menu button and the menu. In the capture phase, so that the page under it does not
  // also act on the key. A dialog opened from the menu, such as Logout, keeps its keys.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!narrow || !open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      const sider = siderRef.current;
      const dialog = (event.target as Element | null)?.closest?.('[role="dialog"]');
      if (dialog && dialog !== sider) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current?.();
        return;
      }
      if (event.key !== 'Tab' || !sider) return;
      const button = buttonId ? document.getElementById(buttonId) : null;
      const ring = [...(button ? [button] : []), ...tabStops(sider)];
      if (ring.length === 0) return;
      const active = document.activeElement as HTMLElement | null;
      let at = ring.findIndex((el) => el === active);
      // On an item of the menu: where the menu itself is.
      if (at < 0 && active) at = ring.findIndex((el) => el.contains(active));
      const next = event.shiftKey ? (at <= 0 ? ring.length - 1 : at - 1) : at < 0 || at === ring.length - 1 ? 0 : at + 1;
      event.preventDefault();
      ring[next].focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [narrow, open, buttonId]);
  const navigate = useNavigate();
  const location = useLocation();
  const [versionModalVisible, setVersionModalVisible] = useState(false);
  const [logoutModalVisible, setLogoutModalVisible] = useState(false);
  // What the open pages would lose, as it was when Logout was chosen.
  const [unsaved, setUnsaved] = useState<UnsavedWork[]>([]);
  const { mode, toggleMode } = useThemeStore();

  const handleLogoutClick = () => {
    setUnsaved(unsavedWork());
    setLogoutModalVisible(true);
  };

  // Local data goes only after the backend confirmed the logout; if it did not,
  // the person is still signed in and keeps everything.
  const endSession = async (clearData: boolean) => {
    setLogoutModalVisible(false);
    try {
      await logout();
    } catch {
      message.error("Logging out didn't work, so you are still signed in. Please try again.");
      return;
    }
    if (clearData) {
      helperStorage.clear();
      localStorage.clear(); // Also clear non-prefixed items
    }
  };

  const handleLogout = () => endSession(false);

  const handleLogoutAndClear = () => endSession(true);

  const handleLogoutCancel = () => {
    // Just close the modal without any action
    setLogoutModalVisible(false);
  };

  const handleVersionClick = () => {
    setVersionModalVisible(true);
  };

  // Handle menu item clicks (left-click only).
  // `MenuInfo` widens `domEvent` to `KeyboardEvent | MouseEvent` — we only
  // ever use the mouse variant here, but take it loosely and narrow below.
  const handleMenuClick: MenuProps['onClick'] = (info) => {
    const { key, domEvent } = info;

    // Special handlers for non-navigation items
    if (key === 'logout') {
      handleLogoutClick();
      return;
    }
    if (key === 'version') {
      handleVersionClick();
      return;
    }
    if (key === 'theme') {
      // Toggle theme when clicking on the menu item (useful in collapsed mode)
      toggleMode();
      return;
    }

    // Check if ctrl/cmd + click
    const isCtrlClick = domEvent.ctrlKey || domEvent.metaKey;

    if (isCtrlClick) {
      // Open in new tab
      window.open(key, '_blank');
    } else {
      // Normal navigation
      navigate(key);
      // The narrow menu closes: the focus goes back to its button rather than to the page's end.
      if (narrow) onClose?.();
    }
  };

  // Handle mouse up to capture middle-click
  const handleMouseUp = (e: React.MouseEvent) => {
    // Only handle middle-click (button 1)
    if (e.button !== 1) return;

    // Find the menu item element first
    let target = e.target as HTMLElement;
    let menuItem: HTMLElement | null = null;

    // Traverse up to find the ant-menu-item element
    while (target && target !== e.currentTarget) {
      if (target.classList && target.classList.contains('ant-menu-item')) {
        menuItem = target;
        break;
      }
      target = target.parentElement as HTMLElement;
    }

    if (!menuItem) return;

    // Now find the element with data-path within the menu item
    const spanWithPath = menuItem.querySelector('[data-path]') as HTMLElement;

    if (!spanWithPath) return;

    const path = spanWithPath.getAttribute('data-path');

    if (!path) return;

    // Open in new tab
    window.open(path, '_blank');
    e.preventDefault();
  };

  const menuItems: MenuItem[] = [
    {
      key: '/workflows',
      icon: <ProjectOutlined />,
      label: <span data-path="/workflows">Workflow</span>,
      title: 'Workflow',
    },
    {
      key: '/instances',
      icon: <AppstoreOutlined />,
      label: <span data-path="/instances">Instances</span>,
      title: 'Instances',
    },
    {
      type: 'divider',
    },
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      label: 'Logout',
      title: 'Logout',
      danger: true,
    },
    {
      key: 'version',
      icon: <InfoCircleOutlined />,
      label: 'Version App',
      title: 'Version App',
    },
    {
      key: 'theme',
      icon: collapsed ? (
        <Tooltip title={mode === 'light' ? 'Light Theme' : 'Dark Theme'} placement="right">
          <BulbOutlined />
        </Tooltip>
      ) : (
        <BulbOutlined />
      ),
      label: collapsed ? (
        <span data-path="">Theme</span>
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
            paddingRight: 8,
          }}
          onClick={(e) => {
            e.stopPropagation();
            toggleMode();
          }}
        >
          <span>Theme</span>
          <Switch
            checked={mode === 'light'}
            size="small"
            checkedChildren="Light"
            unCheckedChildren="Dark"
            onClick={(checked, e) => {
              e.stopPropagation();
              toggleMode();
            }}
            style={{
              backgroundColor: mode === 'light' ? '#1DD1FF' : '#8B5CF6',
            }}
          />
        </div>
      ),
      title: 'Theme',
    },
  ];

  const getSelectedKey = (): string[] => {
    const path = location.pathname;
    if (path.startsWith('/workflows') || path.startsWith('/workflow/')) return ['/workflows'];
    if (path.startsWith('/instances')) return ['/instances'];
    return [];
  };

  return (
    <>
      {narrow && open && (
        <div className="saas-left-side-menu__backdrop" aria-hidden="true" onClick={onClose} />
      )}
      <Sider
        ref={siderRef}
        id={id}
        hidden={!shown}
        {...(narrow && open ? { role: 'dialog', 'aria-modal': true, 'aria-label': 'Menu' } : {})}
        collapsible
        collapsed={collapsed}
        onCollapse={onCollapse}
        width={250}
        collapsedWidth={80}
        theme="dark"
        className="saas-left-side-menu"
        trigger={null}
        style={{
          overflow: 'auto',
          height: 'calc(100vh - 64px)',
          position: 'fixed',
          left: 0,
          top: 64, // Below header
          bottom: 0,
          ...(narrow ? { zIndex: 1001, maxWidth: '85vw', boxShadow: 'var(--refine-shadow-xl)' } : {}),
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }} onMouseUp={handleMouseUp}>
          <Menu
            theme="dark"
            mode="inline"
            selectedKeys={getSelectedKey()}
            onClick={handleMenuClick}
            items={menuItems}
            rootClassName={collapsed ? 'menu-collapsed' : ''}
            inlineIndent={0}
            inlineCollapsed={false}
            style={{
              borderRight: 0,
              borderInlineEnd: 0,
              flex: 1,
              border: 'none',
            }}
          />
          {!narrow && (
          <div className="sidebar-collapse-trigger">
            <Button
              type="text"
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => onCollapse(!collapsed)}
              style={{
                width: '100%',
                height: 48,
                borderTop: '1px solid rgba(255, 255, 255, 0.1)',
                borderRadius: 0,
                color: 'var(--refine-text-secondary)',
              }}
            />
          </div>
          )}
        </div>
      </Sider>

      {/* Logout Confirmation Modal */}
      <Modal
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <LogoutOutlined style={{ color: '#F59E0B', fontSize: 20 }} />
            <span>Confirm Logout</span>
          </div>
        }
        open={logoutModalVisible}
        onCancel={handleLogoutCancel}
        closable={true}
        footer={[
          <Button key="clear" onClick={handleLogoutAndClear}>
            Logout and Clear Data
          </Button>,
          <Button key="logout" danger onClick={handleLogout}>
            Logout
          </Button>,
        ]}
        width={500}
      >
        <p>Do you really want to logout?</p>
        {unsaved.map((work, i) => (
          // Two pages may hold changes to the same entity: the place in the list keys them.
          <p key={i}>{unsavedWorkText(work)}</p>
        ))}
      </Modal>

      {/* Version Info Modal */}
      <Modal
        title=""
        open={versionModalVisible}
        onCancel={() => setVersionModalVisible(false)}
        footer={null}
        width={600}
      >
        <div>
          <h2>UI</h2>
          <div className="detail-tree-item">
            <div className="title-value">
              <div className="name">Version:</div>
              <div className="value">{import.meta.env.VITE_APP_UI_VERSION || '1.0.0'}</div>
            </div>
          </div>
          <div className="detail-tree-item">
            <div className="title-value">
              <div className="name">Build Time:</div>
              <div className="value">{import.meta.env.VITE_APP_UI_BUILD_TIME || new Date().toISOString()}</div>
            </div>
          </div>
          <div className="detail-tree-item">
            <div className="title-value">
              <div className="name">Branch Name:</div>
              <div className="value">{import.meta.env.VITE_APP_UI_BRANCH_NAME || 'main'}</div>
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
};

