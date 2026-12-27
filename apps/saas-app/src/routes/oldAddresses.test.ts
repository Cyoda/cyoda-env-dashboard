import { expect, it } from 'vitest';
import { newAddress } from './oldAddresses';

it.each([
  ['/workflows', '?entityName=a%20b&modelVersion=2&x=1', '/models/a%20b/2/workflows?x=1'],
  ['/workflows', '', '/models'],
  ['/workflows', '?entityName=Order', '/models'],
  ['/workflows', '?entityName=Order&modelVersion=1x&x=1', '/models?x=1'],
  ['/workflow/Order/1/flow', '?x=1', '/models/Order/1/workflows/flow?x=1'],
  ['/workflow/a%2520b/1/c%2Fd', '', '/models/a%2520b/1/workflows/c%2Fd'],
  ['/workflow/Order/x/flow', '', '/models'],
  ['/instances', '?entityName=Order&modelVersion=1&page=3', '/models/Order/1/entities?page=3'],
  ['/instances', '', '/models'],
  ['/instances/e1', '?v=t1&entityName=Order', '/entities/e1?v=t1&entityName=Order'],
  ['/instances/a%2Fb', '?field=%24.note', '/entities/a%2Fb?field=%24.note'],
  ['/instances/e1/workflow', '?v=t1&show=x', '/entities/e1?v=t1&show=workflow'],
])('leads from %s%s to %s', (pathname, search, to) => {
  expect(newAddress(pathname, search)).toBe(to);
});

it.each(['/workflow/Order/1/new', '/models', '/tasks', '/', '/instances/e1/other', '/workflow/new'])('knows no new address for %s', (pathname) => {
  expect(newAddress(pathname, '')).toBeUndefined();
});
