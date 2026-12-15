import React from 'react';
import { Alert, Button, Layout, Spin } from 'antd';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { AppHeader } from './AppHeader';
import { LeftSideMenu } from './LeftSideMenu';
import { useAppStore } from '@cyoda/cyoda-sass-react';
import { useSession } from '../auth/useSession';
import './AppLayout.scss';

const { Content } = Layout;

export const AppLayout: React.FC = () => {
  // Use persisted store for menu collapse state
  const isToggledMenu = useAppStore((state) => state.isToggledMenu);
  const toggleMenu = useAppStore((state) => state.toggleMenu);
  const location = useLocation();
  const { session, isLoading, refetch } = useSession();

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
      <AppHeader />
      <Layout hasSider>
        <LeftSideMenu collapsed={isToggledMenu} onCollapse={toggleMenu} />
        <Layout
          style={{
            marginLeft: isToggledMenu ? 80 : 250,
            marginTop: 56,
            transition: 'margin-left 0.2s',
          }}
        >
          <Content className="saas-app-content">
            <div className="content-wrapper">
              <Outlet />
            </div>
          </Content>
        </Layout>
      </Layout>
    </Layout>
  );
};

