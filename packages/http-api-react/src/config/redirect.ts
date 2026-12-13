export type LoginReason = 'expired' | 'not-authorized' | 'provider-unavailable' | 'sign-in-failed';

// Set while the app is navigating away to end a session, so a stray 401 can't
// override that navigation. Never undone: a page restored from the
// back-forward cache is reloaded instead (see prepareBrowserState).
let suppressed = false;

/**
 * Full-page navigation to the login page. The address the person was on rides
 * along as returnTo, so signing in brings them back to it.
 */
export function redirectToLogin(reason?: LoginReason): void {
  if (suppressed) {
    return;
  }
  const params = new URLSearchParams();
  if (reason) {
    params.set('reason', reason);
  }
  params.set('returnTo', `${window.location.pathname}${window.location.search}`);
  window.location.href = `/login?${params.toString()}`;
}

export function suppressLoginRedirect(): void {
  suppressed = true;
}

export function isLoginRedirectSuppressed(): boolean {
  return suppressed;
}
