import { useLayoutEffect, useState } from 'react';
import { App, Button, Modal } from 'antd';
import { HelperStorage } from '../api';
import { logout } from '../auth/session';
import { unsavedWork, unsavedWorkText, type UnsavedWork } from '../auth/unsavedWork';

const helperStorage = new HelperStorage();

export interface LogoutDialogProps {
  open: boolean;
  onClose(): void;
}

/** Asks before logging out, and says what the open pages would lose. */
export function LogoutDialog({ open, onClose }: LogoutDialogProps) {
  const { message } = App.useApp();
  // As it is when the dialog opens.
  const [unsaved, setUnsaved] = useState<UnsavedWork[]>([]);
  useLayoutEffect(() => {
    if (open) setUnsaved(unsavedWork());
  }, [open]);

  // Local data goes only after the backend confirmed the logout; if it did not,
  // the person is still signed in and keeps everything.
  const endSession = async (clearData: boolean) => {
    onClose();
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

  return (
    <Modal
      title="Log out?"
      open={open}
      onCancel={onClose}
      width={500}
      footer={[
        <Button key="clear" onClick={() => void endSession(true)}>Log out and clear data</Button>,
        <Button key="logout" danger onClick={() => void endSession(false)}>Log out</Button>,
      ]}
    >
      {unsaved.map((work, i) => (
        // Two pages may hold changes to the same entity: the place in the list keys them.
        <p key={i}>{unsavedWorkText(work)}</p>
      ))}
      <p>Clearing the data also removes the settings this browser keeps for the dashboard, such as the theme.</p>
    </Modal>
  );
}
