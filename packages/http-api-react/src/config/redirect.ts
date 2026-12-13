export type LoginReason = 'expired' | 'not-authorized' | 'provider-unavailable' | 'sign-in-failed';

// Set while the app is navigating away to end a session (e.g. an OIDC
// end-session redirect), so a stray 401 can't override that navigation.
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

export function resumeLoginRedirect(): void {
  suppressed = false;
}

export function isLoginRedirectSuppressed(): boolean {
  return suppressed;
}
