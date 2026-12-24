import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { queryClient } from '../../queryClient';

const suppress = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({ suppressLoginRedirect: suppress }));

import { ENTITY_DRAFT_KEY, fetchSession, logout, safeReturnTo, startLogin, SESSION_QUERY_KEY } from '../session';

const assign = vi.fn();
const originalLocation = window.location;
const fetchMock = vi.fn();

function answer(status: number, body: unknown) {
  fetchMock.mockResolvedValueOnce({ ok: status >= 200 && status < 300, status, json: async () => body });
}

describe('session', () => {
  beforeEach(() => {
    assign.mockReset();
    fetchMock.mockReset();
    suppress.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(window, 'location', { value: { assign }, writable: true });
  });
  afterEach(() => {
    Object.defineProperty(window, 'location', { value: originalLocation, writable: true });
    vi.unstubAllGlobals();
  });

  it('fetches /auth/session without the /api base', async () => {
    const info = { environmentName: 'sandbox', provider: { displayName: 'Zitadel' } };
    answer(200, info);
    await expect(fetchSession()).resolves.toEqual(info);
    expect(fetchMock.mock.calls[0][0]).toBe('/auth/session');
  });

  it('rejects when the dashboard does not answer 200', async () => {
    answer(502, {});
    await expect(fetchSession()).rejects.toThrow();
  });

  it('starts sign-in with a full page navigation, with and without returnTo', () => {
    startLogin('/instances?x=1&y=2');
    expect(assign).toHaveBeenLastCalledWith('/auth/login?returnTo=%2Finstances%3Fx%3D1%26y%3D2');
    startLogin();
    expect(assign).toHaveBeenLastCalledWith('/auth/login');
    startLogin('/x', true);
    expect(assign).toHaveBeenLastCalledWith('/auth/login?returnTo=%2Fx&fresh=1');
    startLogin(undefined, true);
    expect(assign).toHaveBeenLastCalledWith('/auth/login?fresh=1');
  });

  it('logs out with POST and no body, drops the cached session, then follows the address', async () => {
    queryClient.setQueryData(SESSION_QUERY_KEY, { environmentName: 'x' });
    answer(200, { endSessionUrl: 'https://idp.example/logout?client_id=c' });
    await logout();
    expect(fetchMock).toHaveBeenCalledWith('/auth/logout', expect.objectContaining({ method: 'POST' }));
    expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
    expect(queryClient.getQueryData(SESSION_QUERY_KEY)).toBeUndefined();
    expect(suppress).toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith('https://idp.example/logout?client_id=c');
  });

  it.each([
    ['an answer it cannot read', () => fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => { throw new SyntaxError('x'); } })],
    ['an answer without an address', () => answer(200, {})],
  ])('goes to /login after a confirmed logout with %s', async (_case, give) => {
    queryClient.setQueryData(SESSION_QUERY_KEY, { environmentName: 'x' });
    give();
    await logout();
    expect(queryClient.getQueryData(SESSION_QUERY_KEY)).toBeUndefined();
    expect(suppress).toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith('/login');
  });

  it('does not navigate or drop the session when the backend does not confirm', async () => {
    queryClient.setQueryData(SESSION_QUERY_KEY, { environmentName: 'x' });
    sessionStorage.setItem(ENTITY_DRAFT_KEY, '{}');
    answer(503, {});
    await expect(logout()).rejects.toThrow();
    expect(assign).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(SESSION_QUERY_KEY)).toBeDefined();
    expect(sessionStorage.getItem(ENTITY_DRAFT_KEY)).toBe('{}');
    sessionStorage.clear();
  });

  it('deletes the edit kept for signing in again once the logout is confirmed', async () => {
    sessionStorage.setItem(ENTITY_DRAFT_KEY, '{}');
    answer(200, {});
    await logout();
    expect(ENTITY_DRAFT_KEY).toBe('entity-draft');
    expect(sessionStorage.getItem(ENTITY_DRAFT_KEY)).toBeNull();
  });

  it.each([
    ['/workflows', '/workflows'],
    ['/instances?x=1#h', '/instances?x=1#h'],
    ['//evil.example', undefined],
    ['/\\evil.example', undefined],
    ['/a\\b', undefined],
    ['/\t/evil.example', undefined],
    ['https://evil.example', undefined],
    ['workflows', undefined],
    ['', undefined],
    [null, undefined],
  ])('safeReturnTo(%j)', (input, expected) => {
    expect(safeReturnTo(input as string | null)).toBe(expected);
  });
});
