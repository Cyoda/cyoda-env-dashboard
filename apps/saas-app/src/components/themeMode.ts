import { useContext } from 'react';
import { ConfigProvider, theme } from 'antd';

/** True when the antd theme around the caller uses the dark algorithm (App.tsx sets it). */
export function useDarkTheme(): boolean {
  const { theme: config } = useContext(ConfigProvider.ConfigContext);
  const algorithms = [config?.algorithm].flat();
  return algorithms.includes(theme.darkAlgorithm);
}

/**
 * The colours of numbers and booleans in data, readable on the theme's background:
 * the 7th shade on light backgrounds, the 9th on dark ones.
 */
export function useValueColours(): { number: string; boolean: string } {
  const { token } = theme.useToken();
  const dark = useDarkTheme();
  return {
    number: dark ? token.blue9 : token.blue7,
    boolean: dark ? token.purple9 : token.purple7,
  };
}
