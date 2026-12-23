import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { ConfigProvider, theme, type ThemeConfig } from 'antd';
import { useDarkTheme, useValueColours } from '../themeMode';

const within = (config?: ThemeConfig) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return config ? <ConfigProvider theme={config}>{children}</ConfigProvider> : <>{children}</>;
  };

const read = (config?: ThemeConfig) =>
  renderHook(() => ({ dark: useDarkTheme(), values: useValueColours(), token: theme.useToken().token }), {
    wrapper: within(config),
  }).result.current;

describe('themeMode', () => {
  it('is light without a theme and with the default algorithm', () => {
    expect(read().dark).toBe(false);
    expect(read({ algorithm: theme.defaultAlgorithm }).dark).toBe(false);
  });

  it('is dark with the dark algorithm, also among others', () => {
    expect(read({ algorithm: theme.darkAlgorithm }).dark).toBe(true);
    expect(read({ algorithm: [theme.darkAlgorithm, theme.compactAlgorithm] }).dark).toBe(true);
  });

  it('gives the 7th shades in light and the 9th in dark', () => {
    const light = read({ algorithm: theme.defaultAlgorithm });
    expect(light.values).toEqual({ number: light.token.blue7, boolean: light.token.purple7 });
    const dark = read({ algorithm: theme.darkAlgorithm });
    expect(dark.values).toEqual({ number: dark.token.blue9, boolean: dark.token.purple9 });
  });
});
