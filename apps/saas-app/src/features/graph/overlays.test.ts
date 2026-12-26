import { describe, expect, it } from 'vitest';
import { entitiesText, overlaysOf } from './overlays';

describe('overlaysOf', () => {
  it('gives every state its count, and 0 where cyoda-go names none', () => {
    const all = overlaysOf('wf', ['open', 'done'], { counts: { open: 1234567, elsewhere: 3 } }).wf!;
    expect(all.open).toEqual({ label: '1,234,567', labelDescription: '1,234,567 entities' });
    expect(all.done).toEqual({ label: '0', labelDescription: '0 entities' });
    expect(Object.keys(all)).toEqual(['open', 'done']);
  });

  it('marks the state of the entity, and shows no numbers without counts', () => {
    const all = overlaysOf('wf', ['open', 'done'], { currentState: 'done' }).wf!;
    expect(all.open).toEqual({});
    expect(all.done).toEqual({ marked: true, markedLabel: 'The entity is in this state now' });
  });

  it('takes a state named like a property of every object', () => {
    const all = overlaysOf('__proto__', ['constructor', '__proto__'], { counts: {} })['__proto__']!;
    expect(all.constructor).toEqual({ label: '0', labelDescription: '0 entities' });
    expect(all['__proto__']).toEqual({ label: '0', labelDescription: '0 entities' });
  });

  it('says one entity', () => expect(entitiesText(1)).toBe('1 entity'));
});
