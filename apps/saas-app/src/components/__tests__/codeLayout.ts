import { afterAll, beforeAll } from 'vitest';

/** For tests only. jsdom has no layout of text ranges, which CodeMirror measures. */
export function fakeCodeLayout(): void {
  const proto = Range.prototype as unknown as Record<string, unknown>;
  const saved: Record<string, unknown> = {};
  beforeAll(() => {
    for (const name of ['getClientRects', 'getBoundingClientRect']) saved[name] = proto[name];
    proto.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
    proto.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
  });
  afterAll(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete proto[name];
      else proto[name] = value;
    }
  });
}
