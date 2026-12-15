import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'cyoda-sass-app-storage';

describe('useAppStore', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('keeps whether the menu is folded, under the key and in the form browsers already hold', async () => {
    const { useAppStore } = await import('../appStore');
    expect(useAppStore.getState().isToggledMenu).toBe(false);
    useAppStore.getState().toggleMenu();
    expect(localStorage.getItem(KEY)).toBe('{"state":{"isToggledMenu":true},"version":0}');
  });

  it('starts with the setting an earlier version of the dashboard saved', async () => {
    localStorage.setItem(KEY, '{"state":{"isToggledMenu":true},"version":0}');
    const { useAppStore } = await import('../appStore');
    expect(useAppStore.getState().isToggledMenu).toBe(true);
  });
});
