import { vi } from 'vitest';

/** Makes window.matchMedia answer as a window of this width would, for `(max-width: …px)` queries. */
export function fakeWidth(width: number): () => void {
  const before = window.matchMedia;
  window.matchMedia = vi.fn((query: string) => {
    const most = /max-width:\s*([\d.]+)px/.exec(query);
    return {
      matches: most ? width <= Number(most[1]) : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    } as unknown as MediaQueryList;
  });
  return () => {
    window.matchMedia = before;
  };
}
