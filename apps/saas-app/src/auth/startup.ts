import { HelperStorage } from '../api';

// Settings of earlier versions that nothing reads any more: the Technical view, and the folded menu.
const OLD_KEYS = ['cyoda_global_ui_settings', 'cyoda-sass-app-storage'];
const OLD_AUTH_PREFIXES = ['oidc.', '@@auth0'];

/**
 * Cleans up what earlier versions left in the browser. Tokens are not kept
 * there any more, and neither the Technical view nor the menu exists.
 */
export function prepareBrowserState(): void {
  new HelperStorage().remove('auth');
  Object.keys(localStorage)
    .filter((key) => OLD_AUTH_PREFIXES.some((prefix) => key.startsWith(prefix)))
    .forEach((key) => localStorage.removeItem(key));

  OLD_KEYS.forEach((key) => localStorage.removeItem(key));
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
