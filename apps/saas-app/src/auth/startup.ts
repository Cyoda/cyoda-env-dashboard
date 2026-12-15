import { HelperStorage } from '@cyoda/http-api-react';

// The setting of the Technical view, which showed the old platform's entities.
const TECHNICAL_VIEW_KEY = 'cyoda_global_ui_settings';
const OLD_AUTH_PREFIXES = ['oidc.', '@@auth0'];

/**
 * Cleans up what earlier versions left in the browser. Tokens are not kept
 * there any more, and the Technical view no longer exists.
 */
export function prepareBrowserState(): void {
  new HelperStorage().remove('auth');
  Object.keys(localStorage)
    .filter((key) => OLD_AUTH_PREFIXES.some((prefix) => key.startsWith(prefix)))
    .forEach((key) => localStorage.removeItem(key));

  localStorage.removeItem(TECHNICAL_VIEW_KEY);
  reloadWhenRestoredFromCache();
}

/**
 * A page restored from the back-forward cache keeps its old state, including a
 * logout or an expired session, and would show that session's data without
 * asking again. Reloading makes it ask the backend.
 */
function reloadWhenRestoredFromCache(): void {
  window.addEventListener('pageshow', reloadIfPersisted);
}

// A named function, so adding it again is a no-op.
function reloadIfPersisted(event: PageTransitionEvent): void {
  if (event.persisted) {
    window.location.reload();
  }
}
