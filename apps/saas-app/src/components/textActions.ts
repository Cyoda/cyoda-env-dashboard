import { useCallback } from 'react';
import { App } from 'antd';

/** Saves text as a JSON file. */
export function downloadText(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // A browser may start the download after the click has returned.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Puts text on the clipboard, and says whether it did. */
export function useCopyText(): (text: string) => Promise<void> {
  const { message } = App.useApp();
  return useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        void message.success('Copied');
      } catch {
        void message.error('Could not copy');
      }
    },
    [message],
  );
}
