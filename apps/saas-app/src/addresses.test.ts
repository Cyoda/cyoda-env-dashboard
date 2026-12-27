import { describe, expect, it } from 'vitest';
import { entityAddress, modelName, placeOf, sameModel, tabAddress, workflowAddress } from './addresses';

const NAMES = ['Order', 'a b', '50%', 'a%2Fb', 'x#y?z', 'Größe', '__proto__', 'new'];

describe('addresses', () => {
  it.each(NAMES)('reads back what it wrote for a model called %s', (name) => {
    const model = { entityName: name, modelVersion: 12 };
    expect(placeOf(tabAddress(model, 'entities'))).toEqual({ model, tab: 'entities' });
    expect(placeOf(tabAddress(model, 'workflows'))).toEqual({ model, tab: 'workflows' });
    expect(placeOf(tabAddress(model, 'schema'))).toEqual({ model, tab: 'schema' });
    expect(placeOf(entityAddress('e 1', model))).toEqual({ model, tab: 'entities', entityId: 'e 1' });
  });

  it.each([...NAMES, 'a/b'])('reads back what it wrote for a workflow called %s', (workflow) => {
    const model = { entityName: 'Order', modelVersion: 1 };
    expect(placeOf(workflowAddress(model, workflow))).toEqual({ model, tab: 'workflows', workflow });
  });

  it('writes the addresses of the design', () => {
    const order = { entityName: 'a b', modelVersion: 2 };
    expect(tabAddress(order, 'workflows')).toBe('/models/a%20b/2/workflows');
    expect(workflowAddress(order, 'c/d')).toBe('/models/a%20b/2/workflows/c%2Fd');
    expect(entityAddress('e1', order)).toBe('/models/a%20b/2/entities/e1');
    expect(entityAddress('e1')).toBe('/entities/e1');
    expect(modelName(order)).toBe('a b 2');
  });

  it('reads an address in parts', () => {
    const model = { entityName: 'Order', modelVersion: 1 };
    expect(placeOf('/entities/e1')).toEqual({ tab: 'entities', entityId: 'e1' });
    expect(placeOf('/models/Order/1')).toEqual({ model });
    expect(placeOf('/models/Order/1/')).toEqual({ model });
    expect(placeOf('/models/Order/1/entities/')).toEqual({ model, tab: 'entities' });
    expect(placeOf('/models/Order/1/schema/x')).toEqual({ model, tab: 'schema' });
    expect(placeOf('/models')).toEqual({});
    expect(placeOf('/login')).toEqual({});
    expect(placeOf('/')).toEqual({});
  });

  it.each(['0', '01', '1x', '-1', '12345678901'])('takes %s for no version, as the backend does', (version) => {
    expect(placeOf(`/models/Order/${version}/entities`)).toEqual({ tab: 'entities' });
  });

  it('leaves out what cannot be decoded', () => {
    expect(placeOf('/models/%zz/1/entities/e1')).toEqual({ tab: 'entities', entityId: 'e1' });
    expect(placeOf('/entities/%zz')).toEqual({ tab: 'entities' });
  });

  it('compares models by name and version', () => {
    const a = { entityName: 'Order', modelVersion: 1 };
    expect(sameModel(a, { ...a })).toBe(true);
    expect(sameModel(a, { ...a, modelVersion: 2 })).toBe(false);
    expect(sameModel(a, { ...a, entityName: 'order' })).toBe(false);
  });
});
