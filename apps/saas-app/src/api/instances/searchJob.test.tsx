import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError, AxiosHeaders, type AxiosAdapter } from 'axios';
import { axios } from '..';
import { ExactNumber } from '../exactJson';
import type { ModelRef } from '../workflows/workflowDocTypes';
import { cancelSearch, searchPage, searchStatus, startSearch, useSearchJob, useSearchPage } from './searchJob';

// With the real axios instance and a fake cyoda-go behind it, so that what goes over the wire is tested:
// the condition as text, digit for digit, and the answers as cyoda-go writes them.

interface Reply { status: number; text: string }
interface Call { method: string; url: string; params?: Record<string, unknown>; body?: string; muted: boolean; at: number }

const json = (status: number, value: unknown): Reply => ({ status, text: JSON.stringify(value) });
const problem = (status: number, code: string | undefined, detail: string): Reply =>
  json(status, { status, detail, ...(code ? { properties: { errorCode: code } } : {}) });

const A = '0b5c2e9a-3f1d-11ee-be56-0242ac120002';
const B = '1c6d3f0b-4a2e-11ee-be56-0242ac120002';
const ref: ModelRef = { entityName: 'Purchase Order', modelVersion: 2 };
const big = (digits: string) => ({ type: 'simple', jsonPath: '$.amount', operatorType: 'EQUALS', value: new ExactNumber(digits) });
const condition = big('12345678901234567890');

const status = (searchJobStatus: string, extra: Record<string, unknown> = {}): Reply =>
  json(200, { searchJobStatus, entitiesCount: 0, calculationTimeMillis: 5, createTime: 't', expirationDate: 'e', ...extra });
const RUNNING = status('RUNNING');
const done = (entitiesCount: number) => status('SUCCESSFUL', { entitiesCount, calculationTimeMillis: 145, finishTime: 'f' });
const notFound = problem(404, 'SEARCH_JOB_NOT_FOUND', 'search job not found');
const pageText =
  '{"content":[{"type":"ENTITY","data":{"amount":12345678901234567890,"name":"x"},' +
  '"meta":{"id":"e1","state":"Open","creationDate":"c","lastUpdateTime":"u"}}],' +
  '"page":{"number":0,"size":20,"totalElements":2,"totalPages":1}}';

let calls: Call[];
let reply: (call: Call) => Reply | Promise<Reply>;
const original = axios.defaults.adapter;

const adapter: AxiosAdapter = async (config) => {
  const call: Call = {
    method: String(config.method).toUpperCase(),
    url: String(config.url),
    params: config.params,
    body: typeof config.data === 'string' ? config.data : undefined,
    muted: (config as { muteErrors?: boolean }).muteErrors === true,
    at: Date.now(),
  };
  calls.push(call);
  const { status: code, text } = await reply(call);
  const response = { status: code, statusText: '', data: text, config, headers: new AxiosHeaders({ 'content-type': 'application/json' }) };
  if (code >= 400) throw new AxiosError('refused', undefined, config, undefined, response);
  return response;
};

/** A fake cyoda-go: each submit gives the next id; statuses are answered in turn, the last one again and again. */
function serve(opts: { submit?: Reply[]; statuses?: Reply[]; page?: Reply; cancel?: Reply } = {}) {
  const ids = [A, B];
  const submits = [...(opts.submit ?? [])];
  const statuses = [...(opts.statuses ?? [RUNNING])];
  reply = ({ method, url }) => {
    if (method === 'POST') return submits.shift() ?? json(200, ids.shift());
    if (method === 'PUT') return opts.cancel ?? json(200, { isCancelled: true, cancelled: true, currentSearchJobStatus: 'CANCELLED' });
    if (url.endsWith('/status')) return statuses.length > 1 ? statuses.shift()! : statuses[0];
    return opts.page ?? { status: 200, text: pageText };
  };
}

const posts = () => calls.filter((c) => c.method === 'POST');
const cancels = () => calls.filter((c) => c.method === 'PUT').map((c) => c.url);
const statusCalls = () => calls.filter((c) => c.url.endsWith('/status'));

beforeEach(() => {
  calls = [];
  serve();
  axios.defaults.adapter = adapter;
});

afterEach(() => {
  axios.defaults.adapter = original;
  vi.useRealTimers();
});

describe('startSearch', () => {
  it('sends the condition with every digit, as a JSON number, and answers the job id', async () => {
    await expect(startSearch(ref, condition)).resolves.toBe(A);
    expect(calls[0]).toMatchObject({ method: 'POST', url: '/search/async/Purchase%20Order/2', muted: true });
    expect(calls[0].body).toBe('{"type":"simple","jsonPath":"$.amount","operatorType":"EQUALS","value":12345678901234567890}');
  });

  it('sends the sort as repeated sort parameters, in their order', async () => {
    await expect(startSearch(ref, condition, ['@creationDate:desc', '$.customer.address.city:asc'])).resolves.toBe(A);
    const url = new URL(calls[0].url, 'http://x');
    expect(url.pathname).toBe('/search/async/Purchase%20Order/2');
    expect(url.searchParams.getAll('sort')).toEqual(['@creationDate:desc', '$.customer.address.city:asc']);
    expect(calls[0].body).toContain('"value":12345678901234567890');
  });

  it('sends no sort parameter without a sort', async () => {
    await startSearch(ref, condition, []);
    expect(calls[0].url).toBe('/search/async/Purchase%20Order/2');
  });

  it('refuses an answer that is not a job id', async () => {
    serve({ submit: [json(200, { id: A })] });
    await expect(startSearch(ref, condition)).rejects.toThrow();
  });

  it('passes on a full queue', async () => {
    serve({ submit: [problem(503, 'SEARCH_QUEUE_FULL', 'search queue is full')] });
    await expect(startSearch(ref, condition)).rejects.toMatchObject({ response: { status: 503 } });
  });
});

describe('searchStatus', () => {
  it.each([
    ['RUNNING', RUNNING, { state: 'running', count: 0, millis: 5 }],
    ['SUCCESSFUL', done(42), { state: 'done', count: 42, millis: 145 }],
    ['FAILED', status('FAILED', { failureReason: 'INVALID_FIELD_PATH: no' }), { state: 'failed', reason: 'INVALID_FIELD_PATH: no' }],
    ['CANCELLED', status('CANCELLED'), { state: 'cancelled' }],
    ['NOT_FOUND', status('NOT_FOUND'), { state: 'expired' }],
    ['404 SEARCH_JOB_NOT_FOUND', notFound, { state: 'expired' }],
  ])('%s', async (_, answer, expected) => {
    serve({ statuses: [answer] });
    await expect(searchStatus(A)).resolves.toMatchObject(expected);
    expect(calls[0]).toMatchObject({ method: 'GET', url: `/search/async/${A}/status`, muted: true });
  });

  it('does not take a 404 of another kind for an expired search', async () => {
    serve({ statuses: [problem(404, undefined, 'Not Found')] });
    await expect(searchStatus(A)).rejects.toMatchObject({ response: { status: 404 } });
  });
});

describe('searchPage', () => {
  it('reads a page of the result, every digit of the data kept', async () => {
    const { items, total } = await searchPage(A, 0, 20, ref);
    expect(calls[0]).toMatchObject({ method: 'GET', url: `/search/async/${A}`, params: { pageSize: 20, pageNumber: 0 }, muted: true });
    expect(total).toBe(2);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      entityId: 'e1', entityName: 'Purchase Order', modelVersion: 2, state: 'Open', creationDate: 'c', lastUpdateTime: 'u',
    });
    expect(JSON.stringify(items[0].data)).toBe('{"amount":12345678901234567890,"name":"x"}');
  });
});

describe('cancelSearch', () => {
  it('PUTs the cancel of the job', async () => {
    await cancelSearch(A);
    expect(calls[0]).toMatchObject({ method: 'PUT', url: `/search/async/${A}/cancel`, muted: true });
  });

  it.each([
    ['has ended', problem(400, undefined, `snapshot by id=${A} is not running. current status=SUCCESSFUL`)],
    ['is gone', notFound],
  ])('is content when the search %s', async (_, answer) => {
    serve({ cancel: answer });
    await expect(cancelSearch(A)).resolves.toBeUndefined();
  });

  it('passes on other failures', async () => {
    serve({ cancel: problem(500, 'SERVER_ERROR', 'boom') });
    await expect(cancelSearch(A)).rejects.toMatchObject({ response: { status: 500 } });
  });
});

describe('useSearchJob', () => {
  let client: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  interface Props { ref?: ModelRef; condition?: unknown; resume?: string; sort?: string[] }
  function mount(props: Props = { ref, condition }) {
    return renderHook(
      ({ ref: r, condition: c, resume, sort }: Props) => {
        const job = useSearchJob(r, c, resume, sort);
        // React Query renders anew only for what was read in a render.
        const { data } = useSearchPage(job, 0, 20);
        return { job, data };
      },
      { initialProps: props, wrapper },
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
    client = new QueryClient();
  });

  afterEach(() => {
    client.clear();
  });

  it.each([
    ['no model', { condition }],
    ['no condition', { ref }],
  ])('is idle with %s, and asks nothing', async (_, props) => {
    const { result } = mount(props);
    await wait(1000);
    expect(result.current.job.state).toBe('idle');
    expect(calls).toEqual([]);
  });

  it('asks for the status after 0.3 s, then at growing intervals up to 3 s', async () => {
    const start = Date.now();
    mount();
    await wait(20000);
    const times = statusCalls().map((c) => c.at - start);
    expect(times[0]).toBe(300);
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    expect(gaps.slice(0, 6)).toEqual([450, 675, 1013, 1520, 2280, 3000]);
    expect(gaps.slice(6).length).toBeGreaterThan(0);
    expect(gaps.slice(6).every((gap) => gap === 3000)).toBe(true);
  });

  it('counts the seconds while it runs, and reads the result page by page once done', async () => {
    serve({ statuses: [RUNNING, RUNNING, RUNNING, RUNNING, done(2)] });
    const { result } = mount();
    await wait(2500);
    expect(result.current.job).toMatchObject({ state: 'running', seconds: 2 });
    expect(calls.some((c) => c.method === 'GET' && !c.url.endsWith('/status'))).toBe(false);
    await wait(1500); // the fifth status, at 3.958 s, says done
    expect(result.current.job).toMatchObject({ state: 'done', total: 2, seconds: 3 });
    await wait(10);
    expect(result.current.data?.total).toBe(2);
    expect(JSON.stringify(result.current.data?.items[0].data)).toBe('{"amount":12345678901234567890,"name":"x"}');
    const asked = statusCalls().length;
    await wait(10000);
    expect(statusCalls().length).toBe(asked); // no more polling once done
    expect(result.current.job.seconds).toBe(3);
  });

  it('cancels a search that runs when the page is left', async () => {
    const { result, unmount } = mount();
    await wait(400);
    expect(result.current.job.state).toBe('running');
    unmount();
    await wait(0);
    expect(cancels()).toEqual([`/search/async/${A}/cancel`]);
    const asked = statusCalls().length;
    await wait(5000);
    expect(statusCalls().length).toBe(asked);
  });

  it('cancels a search left before cyoda-go answered its id', async () => {
    let answer!: (r: Reply) => void;
    reply = (call) => (call.method === 'POST' ? new Promise<Reply>((resolve) => { answer = resolve; }) : json(200, {}));
    const { unmount } = mount();
    await wait(0);
    unmount();
    await act(async () => answer(json(200, A)));
    await wait(0);
    expect(cancels()).toEqual([`/search/async/${A}/cancel`]);
  });

  it('does not cancel a search that is done when the page is left', async () => {
    serve({ statuses: [done(2)] });
    const { result, unmount } = mount();
    await wait(400);
    expect(result.current.job.state).toBe('done');
    unmount();
    await wait(0);
    expect(cancels()).toEqual([]);
  });

  it('a new search cancels the one that runs', async () => {
    const { result, rerender } = mount();
    await wait(400);
    rerender({ ref, condition: big('12345678901234567891') });
    await wait(0);
    expect(cancels()).toEqual([`/search/async/${A}/cancel`]);
    expect(posts()).toHaveLength(2);
    expect(posts()[1].body).toContain('"value":12345678901234567891');
    expect(result.current.job.state).toBe('running');
  });

  it('another sort is another search: it starts anew, with the sort, and cancels the one that runs', async () => {
    const { result, rerender } = mount();
    await wait(400);
    expect(new URL(posts()[0].url, 'http://x').searchParams.getAll('sort')).toEqual([]);
    rerender({ ref, condition, sort: ['@creationDate:desc'] });
    await wait(0);
    expect(cancels()).toEqual([`/search/async/${A}/cancel`]);
    expect(posts()).toHaveLength(2);
    expect(new URL(posts()[1].url, 'http://x').searchParams.getAll('sort')).toEqual(['@creationDate:desc']);
    expect(result.current.job.state).toBe('running');
    // The same sort, as a new list, is the same search.
    rerender({ ref, condition, sort: ['@creationDate:desc'] });
    await wait(400);
    expect(posts()).toHaveLength(2);
  });

  it('the same search, written anew, is not started again', async () => {
    const { rerender } = mount();
    await wait(400);
    rerender({ ref: { ...ref }, condition: big('12345678901234567890') });
    await wait(400);
    expect(posts()).toHaveLength(1);
    expect(cancels()).toEqual([]);
  });

  it('a new search does not cancel one that is done', async () => {
    serve({ statuses: [done(2)] });
    const { result, rerender } = mount();
    await wait(400);
    expect(result.current.job.state).toBe('done');
    rerender({ ref, condition: big('7') });
    await wait(0);
    expect(cancels()).toEqual([]);
    expect(posts()).toHaveLength(2);
    expect(result.current.job.state).toBe('running');
    expect(result.current.job.total).toBeUndefined();
  });

  it('a search that comes back after it went away starts clean, and reads its pages only once done', async () => {
    serve({ statuses: [done(2), RUNNING, done(3)] });
    const { result, rerender } = mount();
    await wait(400);
    expect(result.current.job).toMatchObject({ state: 'done', total: 2 });
    rerender({ ref, condition: undefined });
    expect(result.current.job.state).toBe('idle');
    rerender({ ref, condition });
    expect(result.current.job).toMatchObject({ state: 'running', total: undefined, jobId: undefined });
    expect(result.current.data).toBeUndefined();
    await wait(400);
    expect(result.current.job).toMatchObject({ state: 'running', jobId: B });
    expect(calls.filter((c) => c.url === `/search/async/${B}`)).toEqual([]);
    await wait(500);
    expect(result.current.job).toMatchObject({ state: 'done', total: 3 });
    await wait(10);
    expect(calls.filter((c) => c.url === `/search/async/${B}`)).toHaveLength(1);
    expect(result.current.data?.total).toBe(2); // the fake answers the same page
  });

  it('a failed search that comes back after it went away does not show the old failure', async () => {
    serve({ submit: [problem(503, 'SEARCH_QUEUE_FULL', 'search queue is full')] });
    const { result, rerender } = mount();
    await wait(0);
    expect(result.current.job).toMatchObject({ state: 'failed', detail: 'search queue is full' });
    rerender({ ref, condition: undefined });
    rerender({ ref, condition });
    expect(result.current.job).toMatchObject({ state: 'running', detail: undefined });
    await wait(400);
    expect(result.current.job).toMatchObject({ state: 'running', detail: undefined, jobId: A });
  });

  it('drops a status answer of the old search that comes after a new one started', async () => {
    let answer!: (r: Reply) => void;
    reply = ({ method, url }) => {
      if (method === 'POST') return json(200, posts().length === 1 ? A : B);
      if (method === 'PUT') return json(200, {});
      if (url === `/search/async/${A}/status`) return new Promise<Reply>((resolve) => { answer = resolve; });
      return RUNNING;
    };
    const { result, rerender } = mount();
    await wait(300);
    expect(statusCalls().map((c) => c.url)).toEqual([`/search/async/${A}/status`]);
    rerender({ ref, condition: big('7') });
    await wait(0);
    await act(async () => answer(done(5)));
    await wait(0);
    expect(result.current.job).toMatchObject({ state: 'running', total: undefined, jobId: B });
    expect(cancels()).toEqual([`/search/async/${A}/cancel`]);
  });

  it('tries a status call that failed once again', async () => {
    serve({ statuses: [problem(500, 'SERVER_ERROR', 'boom'), RUNNING, done(1)] });
    const { result } = mount();
    await wait(400);
    expect(result.current.job.state).toBe('running');
    await wait(2000);
    expect(result.current.job).toMatchObject({ state: 'done', total: 1 });
  });

  it('fails when the status cannot be read twice in a row, and stops that search', async () => {
    serve({ statuses: [problem(502, undefined, 'cyoda-go cannot be reached')] });
    const { result, unmount } = mount();
    await wait(1000);
    expect(result.current.job).toMatchObject({ state: 'failed', detail: 'cyoda-go cannot be reached' });
    expect(cancels()).toEqual([`/search/async/${A}/cancel`]);
    unmount();
    await wait(0);
    expect(cancels()).toHaveLength(1);
  });

  it('shows why cyoda-go failed the search, and does not cancel it', async () => {
    serve({ statuses: [status('FAILED', { failureReason: 'STORAGE_UNAVAILABLE: retry' })] });
    const { result, unmount } = mount();
    await wait(400);
    expect(result.current.job).toMatchObject({ state: 'failed', detail: 'STORAGE_UNAVAILABLE: retry' });
    unmount();
    await wait(0);
    expect(cancels()).toEqual([]);
  });

  it('a full queue fails with the reason, and the search can be run again', async () => {
    serve({ submit: [problem(503, 'SEARCH_QUEUE_FULL', 'search queue is full')], statuses: [done(2)] });
    const { result } = mount();
    await wait(0);
    expect(result.current.job).toMatchObject({ state: 'failed', detail: 'search queue is full' });
    act(() => result.current.job.again());
    expect(result.current.job.state).toBe('running');
    await wait(400);
    expect(posts()).toHaveLength(2);
    expect(posts()[1].body).toBe(posts()[0].body);
    expect(result.current.job).toMatchObject({ state: 'done', total: 2 });
  });

  it('an expired search says so, and is not cancelled', async () => {
    serve({ statuses: [notFound] });
    const { result, unmount } = mount();
    await wait(400);
    expect(result.current.job.state).toBe('expired');
    unmount();
    await wait(0);
    expect(cancels()).toEqual([]);
  });

  it('a result that expired while it is read says so', async () => {
    serve({ statuses: [done(2)], page: notFound });
    const { result } = mount();
    await wait(400);
    await wait(10);
    expect(result.current.job.state).toBe('expired');
    expect(calls.filter((c) => c.url === `/search/async/${A}`)).toHaveLength(1); // not tried again
  });

  describe('takes up the job of an earlier run', () => {
    it('done: shows it at once, without a new search, and reads its pages', async () => {
      serve({ statuses: [done(2)] });
      const { result, unmount } = mount({ ref, condition, resume: B });
      await wait(0);
      expect(statusCalls().map((c) => c.url)).toEqual([`/search/async/${B}/status`]);
      expect(posts()).toEqual([]);
      expect(result.current.job).toMatchObject({ state: 'done', total: 2, jobId: B });
      await wait(10);
      expect(calls.filter((c) => c.url === `/search/async/${B}`)).toHaveLength(1);
      expect(result.current.data?.total).toBe(2);
      unmount();
      await wait(0);
      expect(cancels()).toEqual([]);
    });

    it('gone: it has expired, and Search again runs a new search', async () => {
      serve({ statuses: [notFound, RUNNING] });
      const { result } = mount({ ref, condition, resume: B });
      await wait(0);
      expect(result.current.job.state).toBe('expired');
      expect(posts()).toEqual([]);
      act(() => result.current.job.again());
      await wait(0);
      expect(posts()).toHaveLength(1);
      expect(result.current.job).toMatchObject({ state: 'running', jobId: A });
    });

    it.each([
      ['failed', status('FAILED', { failureReason: 'no' })],
      ['cancelled', status('CANCELLED')],
    ])('%s: the search runs anew', async (_, answer) => {
      serve({ statuses: [answer, RUNNING] });
      const { result } = mount({ ref, condition, resume: B });
      await wait(0);
      expect(posts()).toHaveLength(1);
      expect(result.current.job).toMatchObject({ state: 'running', jobId: A });
      await wait(400);
      expect(statusCalls().at(-1)!.url).toBe(`/search/async/${A}/status`);
      expect(cancels()).toEqual([]);
    });

    it('still running: it is watched, and cancelled when the page is left', async () => {
      serve({ statuses: [RUNNING] });
      const { result, unmount } = mount({ ref, condition, resume: B });
      await wait(400);
      expect(result.current.job).toMatchObject({ state: 'running', jobId: B });
      expect(statusCalls().length).toBe(2);
      expect(posts()).toEqual([]);
      unmount();
      await wait(0);
      expect(cancels()).toEqual([`/search/async/${B}/cancel`]);
    });
  });
});
