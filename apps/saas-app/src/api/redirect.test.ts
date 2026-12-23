import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// A fresh module per test: the suppression flag has no way back, by design.
async function load() {
  vi.resetModules();
  return import('./redirect');
}

describe('redirectToLogin', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    Object.defineProperty(window, 'location', {
      value: { href: '/workflows?tab=2', pathname: '/workflows', search: '?tab=2' },
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', { value: originalLocation, writable: true });
  });

  it('navigates to /login with the present path and query as returnTo', async () => {
    const { redirectToLogin } = await load();
    redirectToLogin();
    expect(window.location.href).toBe('/login?returnTo=%2Fworkflows%3Ftab%3D2');
  });

  it('adds the reason when given', async () => {
    const { redirectToLogin } = await load();
    redirectToLogin('expired');
    expect(window.location.href).toBe('/login?reason=expired&returnTo=%2Fworkflows%3Ftab%3D2');
  });

  it('does nothing once suppressed', async () => {
    const { redirectToLogin, suppressLoginRedirect, isLoginRedirectSuppressed } = await load();
    suppressLoginRedirect();
    expect(isLoginRedirectSuppressed()).toBe(true);
    redirectToLogin('expired');
    expect(window.location.href).toBe('/workflows?tab=2');
  });

  it('calls what was registered before it leaves, and no more once it is taken back', async () => {
    const { redirectToLogin, beforeLoginRedirect } = await load();
    const seen: string[] = [];
    const first = vi.fn(() => seen.push(window.location.href));
    const second = vi.fn();
    beforeLoginRedirect(first);
    const stop = beforeLoginRedirect(second);
    stop();
    redirectToLogin('expired');
    expect(seen).toEqual(['/workflows?tab=2']);
    expect(second).not.toHaveBeenCalled();
    expect(window.location.href).toBe('/login?reason=expired&returnTo=%2Fworkflows%3Ftab%3D2');
  });

  it('leaves although a listener fails', async () => {
    const { redirectToLogin, beforeLoginRedirect } = await load();
    const after = vi.fn();
    beforeLoginRedirect(() => {
      throw new Error('full');
    });
    beforeLoginRedirect(after);
    redirectToLogin('expired');
    expect(after).toHaveBeenCalled();
    expect(window.location.href).toBe('/login?reason=expired&returnTo=%2Fworkflows%3Ftab%3D2');
  });

  it('calls no listener once suppressed: a logout is leaving', async () => {
    const { redirectToLogin, beforeLoginRedirect, suppressLoginRedirect } = await load();
    const listener = vi.fn();
    beforeLoginRedirect(listener);
    suppressLoginRedirect();
    redirectToLogin('expired');
    expect(listener).not.toHaveBeenCalled();
  });
});
