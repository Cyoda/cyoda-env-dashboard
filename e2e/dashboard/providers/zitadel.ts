import { call, changeRole, type Fixture, type TestProvider } from './index';

interface Grant {
  id: string;
  projectId: string;
  state: string;
  roleKeys?: string[];
}

export function zitadel(fixture: Fixture): TestProvider {
  const { token, projectId, role } = fixture.providerAdmin;
  const api = `${fixture.providerUrl}/management/v1/users`;

  const grantsOf = async (userId: string): Promise<Grant[]> => {
    const answer = (await call('POST', `${api}/grants/_search`, token, {
      queries: [{ userIdQuery: { userId } }],
    })) as { result?: Grant[] };
    return (answer.result ?? []).filter(
      (g) => g.projectId === projectId && g.state === 'USER_GRANT_STATE_ACTIVE' && g.roleKeys?.includes(role),
    );
  };

  return {
    async signIn(page, user, password) {
      const name = page.locator('#loginName');
      // In a browser that has signed in before, a list of accounts comes first.
      const otherUser = page.getByRole('button', { name: 'Other User' });
      await name.or(otherUser).waitFor();
      if (await otherUser.isVisible()) await otherUser.click();
      await name.fill(user);
      await page.locator('#submit-button').click();
      await page.locator('#password').fill(password);
      await page.locator('#submit-button').click();
      await page.waitForURL((url) => url.origin !== new URL(fixture.providerUrl).origin);
    },

    async setRole(userId, granted) {
      await changeRole(
        granted,
        async () => (await grantsOf(userId)).length > 0,
        async () => {
          if (granted) return call('POST', `${api}/${userId}/grants`, token, { projectId, roleKeys: [role] });
          for (const grant of await grantsOf(userId)) await call('DELETE', `${api}/${userId}/grants/${grant.id}`, token);
        },
      );
    },
  };
}
