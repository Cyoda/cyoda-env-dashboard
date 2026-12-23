import { afterAll, beforeAll } from 'vitest';

/**
 * For tests only. A data router makes a Request on every navigation, and
 * Node's Request refuses jsdom's AbortSignal. Nothing in these tests loads
 * data through the router, so the request goes without one.
 */
export function allowRouterRequests(): void {
  const original = globalThis.Request;
  class TestRequest extends original {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(input, init && { ...init, signal: undefined });
    }
  }
  beforeAll(() => {
    globalThis.Request = TestRequest;
  });
  afterAll(() => {
    globalThis.Request = original;
  });
}
