import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  redirectToLogin,
  suppressLoginRedirect,
  resumeLoginRedirect,
  isLoginRedirectSuppressed,
} from './redirect';

describe('redirectToLogin', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    resumeLoginRedirect();
    Object.defineProperty(window, 'location', {
      value: { href: '/workflows?tab=2', pathname: '/workflows', search: '?tab=2' },
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', { value: originalLocation, writable: true });
  });

  it('navigates to /login with the present path and query as returnTo', () => {
    redirectToLogin();
    expect(window.location.href).toBe('/login?returnTo=%2Fworkflows%3Ftab%3D2');
  });

  it('adds the reason when given', () => {
    redirectToLogin('expired');
    expect(window.location.href).toBe('/login?reason=expired&returnTo=%2Fworkflows%3Ftab%3D2');
  });

  it('does nothing while suppressed, and navigates again once resumed', () => {
    suppressLoginRedirect();
    expect(isLoginRedirectSuppressed()).toBe(true);
    redirectToLogin('expired');
    expect(window.location.href).toBe('/workflows?tab=2');

    resumeLoginRedirect();
    expect(isLoginRedirectSuppressed()).toBe(false);
    redirectToLogin('expired');
    expect(window.location.href).toContain('/login?reason=expired');
  });
});
