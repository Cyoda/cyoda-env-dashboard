import React, { useEffect, useRef } from 'react';
import { Button, Layout } from 'antd';
import { MenuOutlined } from '@ant-design/icons';
import { AppLogo } from './AppLogo';
import { useSession } from '../auth/useSession';
import './AppHeader.scss';

const { Header } = Layout;

export interface AppHeaderProps {
  /** On a narrow screen: the button that opens the menu, and the id of the menu it opens. */
  menu?: { open: boolean; controls: string; onToggle(): void };
}

/** The id of the menu button, so that the focus can come back to it. */
export const MENU_BUTTON_ID = 'app-menu-button';

export const AppHeader: React.FC<AppHeaderProps> = ({ menu }) => {
  const { session } = useSession();

  // While the menu is open, the rest of the header cannot be reached; its button can.
  const logoRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const modal = menu?.open === true;
  useEffect(() => {
    for (const part of [logoRef.current, rightRef.current]) {
      if (!part) continue;
      if (modal) part.setAttribute('inert', '');
      else part.removeAttribute('inert');
    }
  }, [modal]);

  return (
    <Header className="saas-app-header">
      <div className="header-content">
        {menu && (
          <Button
            id={MENU_BUTTON_ID}
            type="text"
            className="menu-button"
            icon={<MenuOutlined />}
            aria-label="Menu"
            aria-expanded={menu.open}
            aria-controls={menu.controls}
            onClick={menu.onToggle}
          />
        )}
        <div ref={logoRef} className="logo-section">
          <AppLogo size="m" />
        </div>

        <div ref={rightRef} className="header-right">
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
