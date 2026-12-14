import { call, changeRole, type Fixture, type TestProvider } from './index';

interface Role {
  id: string;
  name: string;
}

export function keycloak(fixture: Fixture): TestProvider {
  const { username, password: adminPassword, realm, role } = fixture.providerAdmin;
  const admin = `${fixture.providerUrl}/admin/realms/${realm}`;

  // Asked for each time, because it lasts a minute only.
  const adminToken = async (): Promise<string> => {
    const response = await fetch(`${fixture.providerUrl}/realms/master/protocol/openid-connect/token`, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username, password: adminPassword }),
    });
    if (!response.ok) throw new Error(`Keycloak gave no administrator's token: ${response.status}`);
    return ((await response.json()) as { access_token: string }).access_token;
  };

  return {
    async signIn(page, user, password) {
      await page.locator('#username').fill(user);
      await page.locator('#password').fill(password);
      await page.locator('#kc-login').click();
      await page.waitForURL((url) => url.origin !== new URL(fixture.providerUrl).origin);
    },

    async setRole(userId, granted) {
      const token = await adminToken();
      const mappings = `${admin}/users/${userId}/role-mappings/realm`;
      await changeRole(
        granted,
        async () => ((await call('GET', mappings, token)) as Role[]).some((r) => r.name === role),
        async () => call(granted ? 'POST' : 'DELETE', mappings, token, [await call('GET', `${admin}/roles/${role}`, token)]),
      );
    },
  };
}
