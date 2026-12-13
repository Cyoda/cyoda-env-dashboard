import { HelperStorage } from '@cyoda/http-api-react';

const helperStorage = new HelperStorage();

/**
 * The shared useAuth hook is gone: the dashboard backend keeps the session in
 * an HttpOnly cookie. This screen is a Java-platform screen that is removed
 * later, and until then it reads whatever its own sign-in stored.
 */
export function useAuth() {
  return {
    isAuthenticated: helperStorage.has('auth'),
    getToken: (): string | undefined => helperStorage.get('auth')?.token,
  };
}
