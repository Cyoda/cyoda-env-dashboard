import { test as base, expect } from '@playwright/test';

const DASHBOARD = 'http://localhost:5180';

/**
 * Every browser test imports this one, directly or through the other fixtures:
 * a test fails if the dashboard's Content-Security-Policy blocked anything on
 * its pages. The provider's own pages are its concern.
 */
export const test = base.extend<{ cspViolations: string[] }>({
  /** What the policy blocked so far. A test that provokes a violation takes it out. */
  cspViolations: [
    async ({ context }, use) => {
      const violations: string[] = [];
      await context.exposeBinding('__cspViolation', ({ frame }, what: string) => {
        const address = frame.url();
        if (URL.canParse(address) && new URL(address).origin === DASHBOARD) {
          violations.push(`${what} on ${new URL(address).pathname}`);
        }
      });
      await context.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          const report = (window as unknown as { __cspViolation(what: string): void }).__cspViolation;
          report(`${event.effectiveDirective} blocked ${event.blockedURI}`);
        });
      });
      await use(violations);
      expect(violations, 'blocked by the Content-Security-Policy').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
