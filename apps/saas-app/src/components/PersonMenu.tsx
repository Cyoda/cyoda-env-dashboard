import { useEffect, useState } from 'react';
import { Button, Dropdown, Modal } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import { useSession } from '../auth/useSession';
import { useThemeStore } from '../stores/themeStore';
import { LogoutDialog } from './LogoutDialog';

const VERSION: [string, string][] = [
  ['Version:', import.meta.env.VITE_APP_UI_VERSION || '1.0.0'],
  ['Build Time:', import.meta.env.VITE_APP_UI_BUILD_TIME || new Date().toISOString()],
  ['Branch Name:', import.meta.env.VITE_APP_UI_BRANCH_NAME || 'main'],
];

/** The person signed in, with the theme, the version of the web pages and Log out. */
export function PersonMenu() {
  const { session } = useSession();
  const { mode, toggleMode } = useThemeStore();
  const [dialog, setDialog] = useState<'version' | 'logout'>();
  const close = () => setDialog(undefined);
  const [open, setOpen] = useState(false);

  // The Escape that closes the menu is used up: the page under it does not also let go of a selected field.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') event.preventDefault();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open]);

  if (!session?.person) return null;
  const name = session.person.displayName;

  return (
    <>
      <Dropdown
        trigger={['click']}
        open={open}
        onOpenChange={setOpen}
        placement="bottomRight"
        menu={{
          items: [
            { type: 'group', key: 'environment', label: session.environmentName },
            { key: 'theme', label: mode === 'dark' ? 'Light theme' : 'Dark theme', onClick: toggleMode },
            { key: 'version', label: 'Version', onClick: () => setDialog('version') },
            { type: 'divider' },
            { key: 'logout', label: 'Log out', onClick: () => setDialog('logout') },
          ],
        }}
      >
        <Button type="text" className="person-menu" title={name} aria-haspopup="menu">
          <span className="person-menu__name">{name}</span>
          <DownOutlined aria-hidden="true" />
        </Button>
      </Dropdown>
      <LogoutDialog open={dialog === 'logout'} onClose={close} />
      <Modal title="Version" open={dialog === 'version'} onCancel={close} footer={null} width={600}>
        {VERSION.map(([label, value]) => (
          <div key={label} className="detail-tree-item">
            <div className="title-value">
              <div className="name">{label}</div>
              <div className="value">{value}</div>
            </div>
          </div>
        ))}
      </Modal>
    </>
  );
}
