import { expect, it } from 'vitest';
import { modelGroups } from '../modelGroups';

const item = (modelName: string, modelVersion: number) => ({ id: `${modelName}${modelVersion}`, modelName, modelVersion, currentState: 'LOCKED' });
const ITEMS = [item('PreOrder', 1), item('Order', 9), item('Order', 10), item('a.b', 1), item('Order', 1), item('__proto__', 1)];

it('groups by name, sorted, with the newest version first', () => {
  const groups = modelGroups(ITEMS, '');
  expect(groups.map((g) => g.name)).toEqual(['__proto__', 'a.b', 'Order', 'PreOrder'].sort((a, b) => a.localeCompare(b)));
  expect(groups.find((g) => g.name === 'Order')?.versions).toEqual([10, 9, 1]);
});

it('finds a part of the name, in any case, without the blanks around it', () => {
  expect(modelGroups(ITEMS, ' ORD ').map((g) => g.name)).toEqual(['Order', 'PreOrder']);
  expect(modelGroups(ITEMS, '.').map((g) => g.name)).toEqual(['a.b']);
  expect(modelGroups(ITEMS, '(')).toEqual([]);
});
