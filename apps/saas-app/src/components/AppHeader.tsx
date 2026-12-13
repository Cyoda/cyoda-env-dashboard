import React from 'react';
import { Layout } from 'antd';
import { AppLogo } from '@cyoda/ui-lib-react';
import { useSession } from '../auth/useSession';
import './AppHeader.scss';

const { Header } = Layout;

export const AppHeader: React.FC = () => {
  const { session } = useSession();

  return (
    <Header className="saas-app-header">
      <div className="header-content">
        <div className="logo-section">
          <AppLogo size="m" />
        </div>

        <div className="header-right">
          {session?.person && (
            <div className="session-info">
              <span className="environment-name">{session.environmentName}</span>
              <span className="delimiter">|</span>
              <span className="person-name">{session.person.displayName}</span>
            </div>
          )}
        </div>
      </div>
    </Header>
  );
};
