import { suppressLoginRedirect } from '../api';
import { queryClient } from '../queryClient';

export interface SessionInfo {
  environmentName: string;
  provider: { displayName: string };
  /** The session may exist but can't be confirmed at the moment (an outage); there is no person then. */
  status?: 'unconfirmed';
  person?: { id: string; displayName: string };
}

export const SESSION_QUERY_KEY = ['auth', 'session'] as const;

/** Where an entity edit is kept in the tab while the person signs in again. Logging out deletes it. */
export const ENTITY_DRAFT_KEY = 'entity-draft';

/** Never answers 401: a signed-out person is a session without `person` or `status`. */
export async function fetchSession(): Promise<SessionInfo> {
  const response = await fetch('/auth/session', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`The dashboard answered ${response.status}`);
  }
  return (await response.json()) as SessionInfo;
}

/**
 * Accepts only a local path: one leading "/", then no second "/" or "\"
 * (browsers read both as a host) and no control characters (browsers drop
 * tabs and newlines, so "/\t/host" would become "//host").
 */
export function safeReturnTo(value: string | null | undefined): string | undefined {
  if (!value || !/^\/(?![/\\])[^\\]*$/.test(value)) {
    return undefined;
  }
  const hasControlCharacter = [...value].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f);
  return hasControlCharacter ? undefined : value;
}

export function startLogin(returnTo?: string, fresh = false): void {
  const params = new URLSearchParams();
  if (returnTo) params.set('returnTo', returnTo);
  if (fresh) params.set('fresh', '1');
  const query = params.toString();
  window.location.assign(`/auth/login${query ? `?${query}` : ''}`);
}

/**
 * Ends the session at the backend, then goes where it says (the provider's
 * end-session page, or /login). Rejects when the backend did not confirm, so
 * the caller must not clear anything locally in that case.
 */
export async function logout(): Promise<void> {
  const response = await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' });
  if (!response.ok) {
    throw new Error(`The dashboard answered ${response.status}`);
  }
  // The session has ended: an answer without a usable address still leads to /login.
  let endSessionUrl = '/login';
  try {
    const body = (await response.json()) as { endSessionUrl?: unknown } | null;
    if (typeof body?.endSessionUrl === 'string' && body.endSessionUrl !== '') endSessionUrl = body.endSessionUrl;
  } catch {
    // keep /login
  }
  queryClient.removeQueries({ queryKey: SESSION_QUERY_KEY });
  try {
    sessionStorage.removeItem(ENTITY_DRAFT_KEY);
  } catch {
    // Storage that cannot be used holds nothing.
  }
  // A stray 401 from a call still in flight must not override this navigation.
  suppressLoginRedirect();
  window.location.assign(endSessionUrl);
}
