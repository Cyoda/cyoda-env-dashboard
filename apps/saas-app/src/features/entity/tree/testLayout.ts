import { afterAll, beforeAll } from 'vitest';

/**
 * For tests only. jsdom lays nothing out: the scroll box gets a size, and
 * scrolling moves scrollTop, so that the tree draws its rows.
 */
export function fakeLayout(): void {
  const saved: [string, PropertyDescriptor | undefined][] = [];
  beforeAll(() => {
    const size: Record<string, number> = { clientHeight: 600, clientWidth: 900, offsetHeight: 600, offsetWidth: 900 };
    for (const [name, value] of Object.entries(size)) {
      saved.push([name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)]);
      Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
    }
    // As tall as the content, which the virtualiser sizes with style.height.
    saved.push(['scrollHeight', Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')]);
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get(this: HTMLElement) {
        const inner = this.firstElementChild as HTMLElement | null;
        return Math.max(size.clientHeight, parseFloat(inner?.style.height ?? '') || 0);
      },
    });
    saved.push(['scrollTo', Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo')]);
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      writable: true,
      value(this: HTMLElement, options: ScrollToOptions) {
        if (options.top !== undefined) this.scrollTop = options.top;
        // A browser tells of a scroll later, not during the call.
        setTimeout(() => this.dispatchEvent(new Event('scroll')));
      },
    });
  });
  afterAll(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
    }
  });
}
