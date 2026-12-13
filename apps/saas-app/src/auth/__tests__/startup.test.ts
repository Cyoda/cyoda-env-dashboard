import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGlobalUiSettingsStore } from '@cyoda/http-api-react';
import { prepareBrowserState } from '../startup';

const UI_KEY = 'cyoda_global_ui_settings';

describe('prepareBrowserState', () => {
  beforeEach(() => {
    localStorage.clear();
    useGlobalUiSettingsStore.setState({ entityType: 'BUSINESS' });
  });

  it('deletes tokens the old dashboard stored', () => {
    localStorage.setItem('cyoda_auth', '{"token":"t"}');
    localStorage.setItem('oidc.user:http://idp:abc', '{}');
    localStorage.setItem('@@auth0spajs@@::client::aud::openid', '{"refresh_token":"x"}');
    localStorage.setItem('@@auth0spajs@@::client::@@user@@', '{}');

    prepareBrowserState();

    expect(Object.keys(localStorage)).not.toContain('cyoda_auth');
    expect(Object.keys(localStorage).filter((k) => k.startsWith('oidc.') || k.startsWith('@@auth0'))).toEqual([]);
  });

  it('resets a remembered Technical view', () => {
    localStorage.setItem(UI_KEY, JSON.stringify({ state: { entityType: 'PERSISTENCE', isEnabledTechView: true }, version: 0 }));
    useGlobalUiSettingsStore.setState({ entityType: 'PERSISTENCE' });

    prepareBrowserState();

    expect(JSON.parse(localStorage.getItem(UI_KEY)!).state.entityType).toBe('BUSINESS');
    expect(useGlobalUiSettingsStore.getState().entityType).toBe('BUSINESS');
  });

  it('keeps the theme and menu state', () => {
    localStorage.setItem('saas-app-theme', '{"state":{"mode":"light"},"version":0}');
    localStorage.setItem('cyoda-sass-app-storage', '{"state":{"isToggledMenu":true},"version":0}');
    localStorage.setItem(UI_KEY, JSON.stringify({ state: { entityType: 'BUSINESS', isEnabledTechView: false }, version: 0 }));

    prepareBrowserState();

    expect(localStorage.getItem('saas-app-theme')).toBe('{"state":{"mode":"light"},"version":0}');
    expect(localStorage.getItem('cyoda-sass-app-storage')).toBe('{"state":{"isToggledMenu":true},"version":0}');
    expect(JSON.parse(localStorage.getItem(UI_KEY)!).state).toEqual({ entityType: 'BUSINESS', isEnabledTechView: false });
  });

  describe('restore from the back-forward cache', () => {
    const originalLocation = window.location;
    const reload = vi.fn();

    beforeEach(() => {
      reload.mockReset();
      Object.defineProperty(window, 'location', { value: { reload }, writable: true });
    });
    afterEach(() => {
      Object.defineProperty(window, 'location', { value: originalLocation, writable: true });
    });

    const pageshow = (persisted: boolean) =>
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));

    it('reloads on a persisted pageshow and not on an ordinary one', () => {
      prepareBrowserState();
      pageshow(false);
      expect(reload).not.toHaveBeenCalled();
      pageshow(true);
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });
});
