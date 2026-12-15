import React, { useState } from 'react';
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
import { HelperStorage } from '@cyoda/http-api-react';
import { AppLogo } from '@cyoda/ui-lib-react';
import { useThemeStore } from '../stores/themeStore';
import { logout } from '../auth/session';
import './LeftSideMenu.scss';

const { Sider } = Layout;
const helperStorage = new HelperStorage();

type MenuItem = Required<MenuProps>['items'][number];

interface LeftSideMenuProps {
  collapsed: boolean;
  onCollapse: (collapsed: boolean) => void;
}

export const LeftSideMenu: React.FC<LeftSideMenuProps> = ({ collapsed, onCollapse }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [versionModalVisible, setVersionModalVisible] = useState(false);
  const [logoutModalVisible, setLogoutModalVisible] = useState(false);
  const { mode, toggleMode } = useThemeStore();

  const handleLogoutClick = () => {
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
      <Sider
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
          <h2>Platform</h2>
          <div className="detail-tree-item">
            <div className="title-value">
              <div className="name">Version:</div>
              <div className="value">-</div>
            </div>
          </div>
          <div className="detail-tree-item">
            <div className="title-value">
              <div className="name">Build Time:</div>
              <div className="value">-</div>
            </div>
          </div>
          <div className="detail-tree-item">
            <div className="title-value">
              <div className="name">Branch Name:</div>
              <div className="value">-</div>
            </div>
          </div>

          <hr style={{ margin: '16px 0', border: 'none', borderTop: '1px solid #d9d9d9' }} />

          <h2>Client</h2>
          <div className="detail-tree-item">
            <div className="title-value">
              <div className="name">Version:</div>
              <div className="value">-</div>
            </div>
          </div>
          <div className="detail-tree-item">
            <div className="title-value">
              <div className="name">Build Time:</div>
              <div className="value">-</div>
            </div>
          </div>
          <div className="detail-tree-item">
            <div className="title-value">
              <div className="name">Branch Name:</div>
              <div className="value">-</div>
            </div>
          </div>

          <hr style={{ margin: '16px 0', border: 'none', borderTop: '1px solid #d9d9d9' }} />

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

