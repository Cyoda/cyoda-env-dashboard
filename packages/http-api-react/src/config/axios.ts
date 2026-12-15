import axios, { AxiosInstance, AxiosError, InternalAxiosRequestConfig, AxiosResponse } from 'axios';
import { HelperErrors } from '../utils/errors';
import { serializeParams } from '../utils/serializeParams';
import { redirectToLogin } from './redirect';

// Configure default params serializer
axios.defaults.paramsSerializer = { serialize: serializeParams };

type MutableConfig = InternalAxiosRequestConfig & { muteErrors?: boolean };

// The browser holds only an HttpOnly session cookie; the backend adds the
// cyoda token. So the instance reads no stored token and sends no credentials.

let loginRedirectStarted = false;

/**
 * Several calls usually fail together when the session ends; one navigation
 * to the login page is enough.
 */
function goToLoginOnce(): void {
  if (loginRedirectStarted) {
    return;
  }
  loginRedirectStarted = true;
  redirectToLogin('expired');
}

/**
 * Response error handler.
 * 502 and 503 mean the backend or cyoda cannot be reached, which says nothing
 * about the session, so they only show the error.
 */
async function onResponseError(error: AxiosError): Promise<AxiosResponse> {
  const config = error.config as MutableConfig | undefined;
  if (!config?.muteErrors) {
    HelperErrors.handler(error);
  }
  if (error.response?.status === 401) {
    goToLoginOnce();
  }
  return Promise.reject(error);
}

/**
 * Main axios instance for API calls
 */
const instance: AxiosInstance = axios.create({
  baseURL: '/api',
  headers: {
    'X-Requested-With': 'XMLHttpRequest',
  },
  // Treat 303 as success - Cyoda backend returns 303 with response body
  validateStatus: (status) => (status >= 200 && status < 300) || status === 303,
  // Don't follow redirects - we want to handle 303 responses directly
  maxRedirects: 0,
});

instance.interceptors.response.use((response: AxiosResponse) => response, onResponseError);

export default instance;
