import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Layout, Spin } from 'antd';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { AppHeader, MENU_BUTTON_ID } from './AppHeader';
import { LeftSideMenu } from './LeftSideMenu';
import { useAppStore } from '../stores/appStore';
import { useSession } from '../auth/useSession';
import { useNarrow } from './useNarrow';
import './AppLayout.scss';

const { Content } = Layout;

const MENU_ID = 'app-menu';

export const AppLayout: React.FC = () => {
  // Use persisted store for menu collapse state
  const isToggledMenu = useAppStore((state) => state.isToggledMenu);
  const toggleMenu = useAppStore((state) => state.toggleMenu);
  const location = useLocation();
  const { session, isLoading, refetch } = useSession();

  // Below 768 px the menu opens over the page from a button in the header.
  const narrow = useNarrow();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [narrow, location.pathname, location.search]);
  // The page under the open menu cannot be reached, by Tab or by a screen reader.
  const contentRef = useRef<HTMLDivElement>(null);
  const modal = narrow && menuOpen;
  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    if (modal) content.setAttribute('inert', '');
    else content.removeAttribute('inert');
  });
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    document.getElementById(MENU_BUTTON_ID)?.focus();
  }, []);

  // Never render children (and their API calls) before the session is known or without one.
  if (isLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh' }}>
        <Spin size="large" />
      </div>
    );
  }
  // The session may still be alive during an outage: keep the person here rather than send them to sign in.
  if (session?.status === 'unconfirmed') {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh' }}>
        <div style={{ maxWidth: 420 }}>
          <Alert
            type="warning"
            showIcon
            message="Your access can't be confirmed right now. Try again in a moment."
            style={{ marginBottom: 16 }}
          />
          <Button block onClick={refetch}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
  if (!session?.person) {
    const returnTo = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?returnTo=${returnTo}`} replace />;
  }

  return (
    <Layout className="saas-app-layout">
      <AppHeader menu={narrow ? { open: menuOpen, controls: MENU_ID, onToggle: () => setMenuOpen((open) => !open) } : undefined} />
      <Layout hasSider>
        <LeftSideMenu
          id={MENU_ID}
          collapsed={narrow ? false : isToggledMenu}
          onCollapse={toggleMenu}
          narrow={narrow}
          open={menuOpen}
          onClose={closeMenu}
          buttonId={MENU_BUTTON_ID}
        />
        <Layout
          ref={contentRef}
          style={{
            marginLeft: narrow ? 0 : isToggledMenu ? 80 : 250,
            marginTop: 56,
            transition: 'margin-left 0.2s',
          }}
        >
          <Content className="saas-app-content">
            <div className="content-wrapper">
              {/* The first screen loads on its own: the frame stays. */}
              <Suspense fallback={<Spin />}>
                <Outlet />
              </Suspense>
            </div>
          </Content>
        </Layout>
      </Layout>
    </Layout>
  );
};

