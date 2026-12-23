import { describe, expect, it } from 'vitest';
import { reportUnsavedWork, unsavedWork, unsavedWorkText } from '../unsavedWork';

describe('unsaved work', () => {
  it('lists what the pages report, only while they report it', () => {
    let now: { count: number; json: boolean; of: string } | undefined = { count: 2, json: false, of: 'shipment.1 e1' };
    const stop = reportUnsavedWork(() => now);
    expect(unsavedWork()).toEqual([{ count: 2, json: false, of: 'shipment.1 e1' }]);
    now = undefined;
    expect(unsavedWork()).toEqual([]);
    now = { count: 1, json: false, of: 'shipment.1 e1' };
    stop();
    expect(unsavedWork()).toEqual([]);
  });

  it('says what logging out discards', () => {
    expect(unsavedWorkText({ count: 2, json: false, of: 'shipment.1 e1' })).toBe(
      'You have 2 unsaved changes to shipment.1 e1. Logging out discards them.',
    );
    expect(unsavedWorkText({ count: 1, json: false, of: 'shipment.1 e1' })).toBe(
      'You have 1 unsaved change to shipment.1 e1. Logging out discards it.',
    );
    expect(unsavedWorkText({ count: 0, json: true, of: 'shipment.1 e1' })).toBe(
      'You have your unsaved changes to shipment.1 e1. Logging out discards them.',
    );
  });
});
