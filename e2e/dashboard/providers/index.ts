import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { keycloak } from './keycloak';
import { zitadel } from './zitadel';

/** What a test needs from a sign-in provider. The dashboard itself knows none of them. */
export interface TestProvider {
  /** Fills in the provider's own pages, from the first one until it sends the browser away. */
  signIn(page: Page, user: string, password: string): Promise<void>;
  /** Gives or takes the role that admits a person to the dashboard, and returns when the provider shows it. */
  setRole(userId: string, granted: boolean): Promise<void>;
}

interface Person {
  id: string;
  password: string;
}

/** Written by "scripts/dashboard.sh up demo"; a stack that is built again has new ids and passwords. */
export interface Fixture {
  provider: 'zitadel' | 'keycloak';
  providerUrl: string;
  cyodaUrl: string;
  users: { ada: Person; bob: Person };
  providerAdmin: Record<string, string>;
  seedClient: { clientId: string; clientSecret: string };
  model: { name: string; version: number };
  entityId: string;
}

export function readFixture(): Fixture {
  const file = path.resolve(__dirname, '../../../deploy/local/secrets/demo/fixture.json');
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new Error('The demo is not running. Start it: DASHBOARD_ACCESS_RECHECK=5s scripts/dashboard.sh up demo');
  }
  return JSON.parse(text) as Fixture;
}

export function testProvider(fixture: Fixture): TestProvider {
  return { zitadel, keycloak }[fixture.provider](fixture);
}

/** Calls a provider's administration. An error names the request and the status, never a secret. */
export async function call(method: string, url: string, token: string, body?: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${url} answered ${response.status}`);
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}

/** Changes a role if it has to be changed, and waits until the provider's answer shows the change. */
export async function changeRole(
  granted: boolean,
  hasRole: () => Promise<boolean>,
  change: () => Promise<unknown>,
): Promise<void> {
  if ((await hasRole()) === granted) return;
  await change();
  const limit = Date.now() + 10_000;
  while ((await hasRole()) !== granted) {
    if (Date.now() > limit) throw new Error(`The provider does not show the role as ${granted ? 'given' : 'taken away'}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
