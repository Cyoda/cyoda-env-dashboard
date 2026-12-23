import type { CSSProperties } from 'react';
import { theme } from 'antd';

/** A pressed toggle in the colours of a selected row. */
export function usePressed(): (on: boolean, off?: boolean) => CSSProperties | undefined {
  const { token } = theme.useToken();
  return (on, off) => {
    if (off) {
      return { color: token.colorTextDisabled, background: token.colorBgContainerDisabled, cursor: 'not-allowed' };
    }
    return on ? { background: token.controlItemBgActive, borderColor: token.colorPrimary, fontWeight: 600 } : undefined;
  };
}
