import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';

const redirectToLogin = vi.hoisted(() => vi.fn());
vi.mock('./redirect', () => ({ redirectToLogin }));
vi.mock('../utils/errors', () => ({ HelperErrors: { handler: vi.fn() } }));

import instance, { axiosPlatform } from './axios';

function answering(status: number, seen: InternalAxiosRequestConfig[] = []): AxiosAdapter {
  return async (config) => {
    seen.push(config);
    const response = { status, statusText: '', data: {}, headers: {}, config };
    if (status >= 200 && status < 300) return response;
    throw new AxiosError('failed', String(status), config, null, response);
  };
}

describe('main axios instance', () => {
  beforeEach(() => {
    redirectToLogin.mockClear();
    localStorage.clear();
  });

  it('calls /api on the same origin', () => {
    expect(instance.defaults.baseURL).toBe('/api');
  });

  it('sends no Authorization header, even with an old token in storage', async () => {
    localStorage.setItem('cyoda_auth', JSON.stringify({ token: 'old-token' }));
    const seen: InternalAxiosRequestConfig[] = [];
    await instance.get('/entity', { adapter: answering(200, seen) });
    await axiosPlatform.get('/platform-api/x', { adapter: answering(200, seen) });
    expect(seen).toHaveLength(2);
    seen.forEach((config) => expect(config.headers.has('Authorization')).toBe(false));
  });

  it('goes to the login page once when several calls answer 401', async () => {
    const calls = await Promise.allSettled([
      instance.get('/a', { adapter: answering(401) }),
      instance.get('/b', { adapter: answering(401) }),
      axiosPlatform.get('/c', { adapter: answering(401) }),
    ]);
    calls.forEach((call) => expect(call.status).toBe('rejected'));
    expect(redirectToLogin).toHaveBeenCalledTimes(1);
    expect(redirectToLogin).toHaveBeenCalledWith('expired');
  });

  it.each([502, 503])('does not go to the login page on %i', async (status) => {
    await expect(instance.get('/a', { adapter: answering(status) })).rejects.toBeTruthy();
    expect(redirectToLogin).not.toHaveBeenCalled();
  });
});
