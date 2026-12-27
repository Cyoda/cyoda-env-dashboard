import { describe, expect, it } from 'vitest';
import { act, render } from '@testing-library/react';
import { flushSync } from 'react-dom';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { allowRouterRequests } from '../../components/__tests__/dataRouter';
import type { ModelRef } from '../../api/workflows/workflowDocTypes';
import { useOwnAddress, useViewState } from './useViewState';

allowRouterRequests();

type Result = ReturnType<typeof useViewState>;

/** The hook in a data router, as in the app. `fields` has the field of every render. */
type Entry = string | { pathname: string; search: string; state: unknown };

function setup(url: Entry | Entry[], own?: { id: string; ref?: ModelRef }) {
  const entries = Array.isArray(url) ? url : [url];
  const hook: { result: { current: Result } } = { result: { current: undefined as unknown as Result } };
  const seen = { fields: [] as (string | undefined)[] };
  function Probe() {
    const result = useViewState();
    useOwnAddress(own?.id ?? '', own?.ref);
    hook.result.current = result;
    seen.fields.push(result[0].field);
    return null;
  }
  const router = createMemoryRouter([{ path: '*', element: <Probe /> }], {
    initialEntries: entries,
    initialIndex: entries.length - 1,
  });
  render(<RouterProvider router={router} />);
  const params = () => new URLSearchParams(router.state.location.search);
  const back = () => void router.navigate(-1);
  return { hook, seen, router, params, back };
}

/**
 * As in a browser: each change comes from a key or a click, urgent, and only the microtasks run after
 * it, not the transition React Router shows the address in. `settle` lets everything run.
 */
async function likeABrowser(run: (tools: { urgent: (f: () => void) => void; microtasks: () => Promise<void> }) => Promise<void>) {
  const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const actEnvironment = scope.IS_REACT_ACT_ENVIRONMENT;
  scope.IS_REACT_ACT_ENVIRONMENT = false;
  const microtasks = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  try {
    await run({ urgent: (f) => flushSync(f), microtasks });
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    scope.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
  }
}

describe('useViewState', () => {
  it('reads v, field, with, view and alone', () => {
    const { hook } = setup('/models/order/1/entities/e1?v=tx1&field=%24.a.b&with=tx0&view=json&alone=%24.a');
    expect(hook.result.current[0]).toEqual({ version: 'tx1', field: '$.a.b', compareWith: 'tx0', view: 'json', alone: '$.a', show: 'data' });
  });

  it('takes the tree when view is absent or unknown', () => {
    expect(setup('/models/order/1/entities/e1').hook.result.current[0]).toEqual({ view: 'tree', show: 'data' });
    expect(setup('/models/order/1/entities/e1?view=other').hook.result.current[0].view).toBe('tree');
  });

  it('reads and writes show=workflow; Data has no parameter', () => {
    const { hook, params } = setup('/models/order/1/entities/e1?v=tx1&field=%24.a&view=json&with=tx0&alone=%24.a');
    act(() => hook.result.current[1]({ show: 'workflow' }));
    expect(hook.result.current[0].show).toBe('workflow');
    expect(params().get('show')).toBe('workflow');
    act(() => hook.result.current[1]({ show: 'data' }));
    expect(params().toString()).toBe('v=tx1&field=%24.a&view=json&with=tx0&alone=%24.a');
    expect(setup('/models/order/1/entities/e1?show=other').hook.result.current[0].show).toBe('data');
  });

  it('keeps every other parameter and pushes by default', async () => {
    const { hook, params, back } = setup('/models/order/1/entities/e1?entityName=order&modelVersion=1&workflowName=wf&tab=data');
    act(() => hook.result.current[1]({ version: 'tx1' }));
    expect(params().get('v')).toBe('tx1');
    expect(params().get('entityName')).toBe('order');
    expect(params().get('modelVersion')).toBe('1');
    expect(params().get('workflowName')).toBe('wf');
    expect(params().get('tab')).toBe('data');
    await act(async () => back());
    expect(params().get('v')).toBeNull();
    expect(hook.result.current[0].version).toBeUndefined();
  });

  it('replaces when asked to', async () => {
    const { hook, back } = setup('/models/order/1/entities/e1?entityName=order');
    act(() => hook.result.current[1]({ field: '$.a' }));
    act(() => hook.result.current[1]({ view: 'json' }, 'replace'));
    expect(hook.result.current[0]).toMatchObject({ field: '$.a', view: 'json' });
    await act(async () => back());
    // The replaced entry is gone: back leads to the one before the field was chosen.
    expect(hook.result.current[0]).toEqual({ view: 'tree', show: 'data' });
  });

  it('removes a parameter set to undefined and writes the tree as no view', () => {
    const { hook, router } = setup('/models/order/1/entities/e1?v=tx1&view=json&alone=%24.a&entityName=order');
    act(() => hook.result.current[1]({ version: undefined, view: 'tree', alone: undefined }));
    expect(router.state.location.search).toBe('?entityName=order');
  });

  it('does not navigate when nothing changes', () => {
    const { hook, router } = setup('/models/order/1/entities/e1?v=tx1');
    const before = router.state.location.key;
    act(() => hook.result.current[1]({ version: 'tx1' }));
    expect(router.state.location.key).toBe(before);
  });

  it('has the field asked for at once, and a late address does not take it back; Back still leads back', async () => {
    const { hook, seen, params, back } = setup('/models/order/1/entities/e1?entityName=order');
    await likeABrowser(async ({ urgent, microtasks }) => {
      const ask = (field: string) => urgent(() => hook.result.current[1]({ field }, 'replace'));
      ask('$.a');
      await microtasks();
      expect(hook.result.current[0].field).toBe('$.a');
      ask('$.b');
      await microtasks();
      expect(hook.result.current[0].field).toBe('$.b');
      ask('$.a');
      await microtasks();
      expect(hook.result.current[0].field).toBe('$.a');
      seen.fields.length = 0;
    });
    expect(seen.fields.every((field) => field === '$.a')).toBe(true);
    expect(params().get('field')).toBe('$.a');
    expect(params().get('entityName')).toBe('order');

    act(() => hook.result.current[1]({ field: '$.c' }));
    expect(hook.result.current[0].field).toBe('$.c');
    await act(async () => back());
    expect(hook.result.current[0].field).toBe('$.a');
  });

  it('Back wins over a field still on its way, and the next change keeps what Back shows', async () => {
    const { hook, params, back } = setup('/models/order/1/entities/e1?field=%24.a');
    await likeABrowser(async ({ urgent, microtasks }) => {
      urgent(() => hook.result.current[1]({ field: '$.b' }));
      await microtasks();
      expect(hook.result.current[0].field).toBe('$.b');
      urgent(() => back());
      await microtasks();
      expect(hook.result.current[0].field).toBe('$.a');
    });
    expect(hook.result.current[0].field).toBe('$.a');
    act(() => hook.result.current[1]({ alone: '$.x' }));
    expect(params().get('field')).toBe('$.a');
    expect(params().get('alone')).toBe('$.x');
  });

  it('Back to an entry with a field the keys passed through shows that field', async () => {
    const { hook, params, back } = setup(['/models/order/1/entities/e1?field=%24.b', '/models/order/1/entities/e1?x=1']);
    await likeABrowser(async ({ urgent, microtasks }) => {
      for (const field of ['$.a', '$.b', '$.a']) {
        urgent(() => hook.result.current[1]({ field }, 'replace'));
        await microtasks();
      }
      expect(hook.result.current[0].field).toBe('$.a');
    });
    expect(params().get('field')).toBe('$.a');
    await likeABrowser(async ({ urgent, microtasks }) => {
      urgent(() => back());
      await microtasks();
    });
    expect(params().get('field')).toBe('$.b');
    expect(hook.result.current[0].field).toBe('$.b');
  });

  it("ignores the address of another page the router moved to before this one is gone", async () => {
    const { hook, router } = setup('/models/order/1/entities/A?field=%24.a&entityName=order');
    await likeABrowser(async ({ urgent, microtasks }) => {
      urgent(() => void router.navigate('/models/order/1/entities/B?field=%24.z&entityName=other'));
      await microtasks();
      // Still the page of A, until it is gone: its own field, and a change writes nothing.
      expect(hook.result.current[0].field).toBe('$.a');
      const key = router.state.location.key;
      urgent(() => hook.result.current[1]({ field: '$.q' }));
      await microtasks();
      expect(router.state.location.key).toBe(key);
      expect(`${router.state.location.pathname}${router.state.location.search}`).toBe('/models/order/1/entities/B?field=%24.z&entityName=other');
    });
  });
});

describe('useViewState and the state of the history entry', () => {
  const FROM = { find: '{"modelRef":{}}', page: 2, job: 'j1' };
  const at = (state: unknown): Entry => ({ pathname: '/models/order/1/entities/e1', search: '?entityName=order', state });

  it('keeps the whole state when it replaces the entry, and only where it came from when it pushes one', () => {
    const { hook, router } = setup(at({ from: FROM, picks: 'p', other: 1 }));
    act(() => hook.result.current[1]({ field: '$.a' }, 'replace'));
    expect(router.state.location.state).toEqual({ from: FROM, picks: 'p', other: 1 });
    act(() => hook.result.current[1]({ field: '$.b' }));
    expect(router.state.location.search).toBe('?entityName=order&field=%24.b');
    expect(router.state.location.state).toEqual({ from: FROM });
  });

  it('pushes no state for an entry that came from nowhere', () => {
    const { hook, router } = setup(at({ picks: 'p' }));
    act(() => hook.result.current[1]({ field: '$.b' }));
    expect(router.state.location.state).toBeNull();
  });

  it('adds to the state of the entry, in its place, and keeps the address', async () => {
    const { hook, router, back } = setup(['/start', at({ from: FROM })]);
    act(() => hook.result.current[1]({ field: '$.a' }, 'replace'));
    act(() => hook.result.current[2]({ picks: 'p' }));
    expect(router.state.location.search).toBe('?entityName=order&field=%24.a');
    expect(router.state.location.state).toEqual({ from: FROM, picks: 'p' });
    await act(async () => back());
    expect(router.state.location.pathname).toBe('/start');
  });
});

describe('useOwnAddress', () => {
  const ORDER = { entityName: 'order', modelVersion: 1 };
  const at = (router: ReturnType<typeof setup>['router']) => {
    const { pathname, search, hash } = router.state.location;
    return `${pathname}${search}${hash}`;
  };

  it.each(['/entities/e1', '/models/other/9/entities/e1', '/models/order/x/entities/e1'])(
    'puts the model of the entity into %s, in its place, with query, hash and state',
    async (pathname) => {
      const { router, back } = setup(['/start', { pathname, search: '?v=t1', hash: '#h', state: { picks: 'p' } } as Entry], { id: 'e1', ref: ORDER });
      expect(at(router)).toBe('/models/order/1/entities/e1?v=t1#h');
      expect(router.state.location.state).toEqual({ picks: 'p' });
      await act(async () => back());
      expect(router.state.location.pathname).toBe('/start');
    },
  );

  it.each([
    ['names it already', '/models/Order/1/entities/e1?v=t1', { entityName: 'Order', modelVersion: 1 }],
    ['names it in another encoding', '/models/%4Frder/1/entities/e%31', { entityName: 'Order', modelVersion: 1 }],
    ['is of an entity whose model is not known', '/entities/e1?v=t1', undefined],
    ['is of another entity', '/entities/e2', ORDER],
    ['is of another page', '/models/other/1/workflows', ORDER],
  ])('leaves an address alone that %s', (_, url, ref) => {
    const { router } = setup(url, { id: 'e1', ref });
    expect(router.state.location.key).toBe('default');
    expect(at(router)).toBe(url);
  });

  it('corrects an address the open page is led to later', async () => {
    const { router } = setup('/models/order/1/entities/e1', { id: 'e1', ref: ORDER });
    await act(async () => router.navigate('/models/other/2/entities/e1?v=t1'));
    expect(at(router)).toBe('/models/order/1/entities/e1?v=t1');
  });

  it('a change made before the corrected address is rendered stays, at that address', async () => {
    const { hook, router } = setup('/entities/e1?x=1', { id: 'e1' });
    await likeABrowser(async ({ urgent, microtasks }) => {
      urgent(() => {
        void router.navigate('/models/order/1/entities/e1?x=1', { replace: true, state: { from: 1 } });
        hook.result.current[1]({ field: '$.a' }, 'replace');
        hook.result.current[2]({ picks: 'p' });
      });
      await microtasks();
      expect(hook.result.current[0].field).toBe('$.a');
    });
    expect(at(router)).toBe('/models/order/1/entities/e1?x=1&field=%24.a');
    expect(router.state.location.state).toEqual({ from: 1, picks: 'p' });
  });
});
