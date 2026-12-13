import { HelperStorage, useGlobalUiSettingsStore } from '@cyoda/http-api-react';

const UI_SETTINGS_KEY = 'cyoda_global_ui_settings';
const OLD_AUTH_PREFIXES = ['oidc.', '@@auth0'];

/**
 * Cleans up what the old dashboard left in the browser. Tokens are not kept
 * there any more, and the Technical view (Java platform) no longer exists.
 */
export function prepareBrowserState(): void {
  new HelperStorage().remove('auth');
  Object.keys(localStorage)
    .filter((key) => OLD_AUTH_PREFIXES.some((prefix) => key.startsWith(prefix)))
    .forEach((key) => localStorage.removeItem(key));

  resetTechnicalView();
}

function resetTechnicalView(): void {
  // The store hydrated when it was imported, so correct it as well as its storage.
  const store = useGlobalUiSettingsStore.getState();
  if (store.entityType === 'PERSISTENCE') {
    store.setEntityType('BUSINESS');
  }
  try {
    const stored = JSON.parse(localStorage.getItem(UI_SETTINGS_KEY) ?? 'null');
    if (stored?.state?.entityType === 'PERSISTENCE') {
      stored.state.entityType = 'BUSINESS';
      localStorage.setItem(UI_SETTINGS_KEY, JSON.stringify(stored));
    }
  } catch {
    localStorage.removeItem(UI_SETTINGS_KEY);
  }
}
