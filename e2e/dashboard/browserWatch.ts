import type { CDPSession, Page, Request, Response } from '@playwright/test';

const JWT = /eyJ[\w-]+\.eyJ/;
// Not every provider's tokens are JWTs, but the answers that carry them name them.
const NAMED_TOKEN = /"(access|refresh|id)_token"/;

// Answers of the backend differ each time. All others are files of the web build.
const isBackend = (pathname: string) => /^\/(auth|api)\//.test(pathname);
const isRedirect = (status: number) => status >= 300 && status < 400;

/**
 * Notes what a page receives and where it sends requests. A finding names the
 * place only: a report must not repeat a token.
 */
export class BrowserWatch {
  readonly tokens = new Set<string>();
  readonly outside = new Set<string>();
  /** Uncaught errors and violations of the Content-Security-Policy on the dashboard's pages. */
  readonly faults: string[] = [];
  /** The paths of the dashboard's answers whose body was looked at. */
  readonly read = new Set<string>();
  /** For each kind of answer, how many the page got and nobody looked at. */
  private readonly open = new Map<string, { pathname: string; count: number }>();
  private readonly pending: Promise<void>[] = [];

  private constructor(
    private readonly dashboard: string,
    private readonly provider: string,
  ) {}

  static async start(page: Page, dashboard: string, provider: string): Promise<BrowserWatch> {
    const watch = new BrowserWatch(new URL(dashboard).origin, new URL(provider).origin);
    const context = page.context();
    context.on('request', (request) => watch.later(watch.request(request)));
    context.on('response', (response) => watch.later(watch.response(response)));
    page.on('websocket', (socket) => watch.address(socket.url().replace(/^ws/, 'http')));
    // Unlike a request's address, this one has the part after "#".
    page.on('framenavigated', (frame) => watch.address(frame.url()));

    // The browser forgets a body when the page moves on, as it does right after
    // some answers. So bodies are read on their way in; they pass unchanged.
    const browser = await context.newCDPSession(page);
    browser.on('Fetch.requestPaused', ({ requestId, request, responseStatusCode }) =>
      watch.later(watch.body(browser, requestId, request, responseStatusCode)),
    );
    await browser.send('Fetch.enable', {
      patterns: [{ urlPattern: `${watch.dashboard}/*`, requestStage: 'Response' }],
    });

    context.on('weberror', (error) => {
      if (watch.isDashboard(error.page()?.url() ?? '')) watch.faults.push(`uncaught: ${error.error().message}`);
    });
    await context.exposeBinding('__cspViolation', ({ frame }, what: string) => {
      if (watch.isDashboard(frame.url())) watch.faults.push(`Content-Security-Policy: ${what}`);
    });
    await context.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (event) => {
        const report = (window as unknown as { __cspViolation(what: string): void }).__cspViolation;
        report(`${event.violatedDirective} blocked ${event.blockedURI}`);
      });
    });
    return watch;
  }

  /** Looks at what scripts of the page could read now. */
  async storage(page: Page): Promise<void> {
    const found = await page.evaluate(() => ({
      'local storage': JSON.stringify(localStorage),
      'session storage': JSON.stringify(sessionStorage),
      'cookies that scripts can read': document.cookie,
      address: location.href,
    }));
    for (const [place, text] of Object.entries(found)) this.scan(text, place);
    for (const cookie of await page.context().cookies(this.dashboard)) this.scan(cookie.value, `cookie ${cookie.name}`);
  }

  /** Returns when everything seen so far has been looked at. */
  async settled(): Promise<void> {
    while (this.pending.length > 0) await Promise.all(this.pending.splice(0));
  }

  /**
   * Answers whose body nobody looked at, so nothing is known about them. A file
   * that comes again from the browser's cache counts as looked at.
   */
  get unread(): string[] {
    return [...this.open]
      .filter(([, { pathname, count }]) => count > 0 && (isBackend(pathname) || !this.read.has(pathname)))
      .map(([answer]) => answer);
  }

  private count(method: string, address: string, status: number, change: 1 | -1): void {
    const { pathname } = new URL(address);
    const answer = `${method} ${pathname} ${status}`;
    this.open.set(answer, { pathname, count: (this.open.get(answer)?.count ?? 0) + change });
  }

  private later(work: Promise<void>): void {
    this.pending.push(work);
  }

  private isDashboard(address: string): boolean {
    return URL.canParse(address) && new URL(address).origin === this.dashboard;
  }

  private scan(text: string, place: string): void {
    if (JWT.test(text)) this.tokens.add(place);
  }

  private address(address: string): void {
    if (!/^https?:/.test(address)) return; // data:, blob: and about: reach no server
    const { origin, pathname } = new URL(address);
    if (origin !== this.dashboard && origin !== this.provider) this.outside.add(origin + pathname);
    // The provider's own pages are its concern.
    if (origin === this.dashboard) this.scan(address, `address ${pathname}`);
  }

  private async request(request: Request): Promise<void> {
    this.address(request.url());
    if (!this.isDashboard(request.url())) return;
    const { pathname } = new URL(request.url());
    for (const [name, value] of Object.entries(await request.allHeaders())) {
      this.scan(value, `request header ${name} of ${pathname}`);
    }
  }

  private async response(response: Response): Promise<void> {
    if (!this.isDashboard(response.url())) return;
    const { pathname } = new URL(response.url());
    for (const { name, value } of await response.headersArray()) {
      this.scan(value, `answer header ${name} of ${pathname}`);
    }
    if (!isRedirect(response.status())) {
      this.count(response.request().method(), response.url(), response.status(), 1);
    }
  }

  private async body(
    browser: CDPSession,
    requestId: string,
    request: { method: string; url: string },
    status: number | undefined, // none: the request failed
  ): Promise<void> {
    try {
      if (status === undefined || isRedirect(status)) return;
      const { body, base64Encoded } = await browser.send('Fetch.getResponseBody', { requestId });
      const text = base64Encoded ? Buffer.from(body, 'base64').toString() : body;
      const { pathname } = new URL(request.url);
      this.scan(text, `answer ${pathname}`);
      if (isBackend(pathname) && NAMED_TOKEN.test(text)) this.tokens.add(`answer ${pathname}`);
      this.read.add(pathname);
      this.count(request.method, request.url, status, -1);
    } catch {
      // It stays among the unread ones.
    } finally {
      await browser.send('Fetch.continueRequest', { requestId }).catch(() => {}); // the page may be gone
    }
  }
}
