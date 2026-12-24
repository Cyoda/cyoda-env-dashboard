import React from 'react';
import { describe, expect, it } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { flushSync } from 'react-dom';
import { MemoryRouter, useLocation, useNavigate, type Location } from 'react-router-dom';
import { useViewState } from './useViewState';

function setup(url: string) {
  const seen: { location?: Location; back?: () => void; fields: (string | undefined)[] } = { fields: [] };
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
  );
  const hook = renderHook(
    () => {
      seen.location = useLocation();
      const navigate = useNavigate();
      seen.back = () => navigate(-1);
      const result = useViewState();
      seen.fields.push(result[0].field);
      return result;
    },
    { wrapper },
  );
  return { hook, seen };
}

describe('useViewState', () => {
  it('reads v, field, with, view and alone', () => {
    const { hook } = setup('/instances/e1?v=tx1&field=%24.a.b&with=tx0&view=json&alone=%24.a');
    expect(hook.result.current[0]).toEqual({ version: 'tx1', field: '$.a.b', compareWith: 'tx0', view: 'json', alone: '$.a' });
  });

  it('takes the tree when view is absent or unknown', () => {
    expect(setup('/instances/e1').hook.result.current[0]).toEqual({ view: 'tree' });
    expect(setup('/instances/e1?view=other').hook.result.current[0].view).toBe('tree');
  });

  it('keeps every other parameter and pushes by default', () => {
    const { hook, seen } = setup('/instances/e1?entityName=order&modelVersion=1&workflowName=wf&tab=data');
    act(() => hook.result.current[1]({ version: 'tx1' }));
    const params = new URLSearchParams(seen.location!.search);
    expect(params.get('v')).toBe('tx1');
    expect(params.get('entityName')).toBe('order');
    expect(params.get('modelVersion')).toBe('1');
    expect(params.get('workflowName')).toBe('wf');
    expect(params.get('tab')).toBe('data');
    act(() => seen.back!());
    expect(new URLSearchParams(seen.location!.search).get('v')).toBeNull();
    expect(hook.result.current[0].version).toBeUndefined();
  });

  it('replaces when asked to', () => {
    const { hook, seen } = setup('/instances/e1?entityName=order');
    act(() => hook.result.current[1]({ field: '$.a' }));
    act(() => hook.result.current[1]({ view: 'json' }, 'replace'));
    expect(hook.result.current[0]).toMatchObject({ field: '$.a', view: 'json' });
    act(() => seen.back!());
    // The replaced entry is gone: back leads to the one before the field was chosen.
    expect(hook.result.current[0]).toEqual({ view: 'tree' });
  });

  it('removes a parameter set to undefined and writes the tree as no view', () => {
    const { hook, seen } = setup('/instances/e1?v=tx1&view=json&alone=%24.a&entityName=order');
    act(() => hook.result.current[1]({ version: undefined, view: 'tree', alone: undefined }));
    expect(seen.location!.search).toBe('?entityName=order');
  });

  it('does not navigate when nothing changes', () => {
    const { hook, seen } = setup('/instances/e1?v=tx1');
    const before = seen.location!.key;
    act(() => hook.result.current[1]({ version: 'tx1' }));
    expect(seen.location!.key).toBe(before);
  });

  it('has the field asked for at once, and a late address does not take it back; Back still leads back', async () => {
    const { hook, seen } = setup('/instances/e1?entityName=order');
    const actEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    // As in a browser: each change comes from a key, urgent, and only the microtasks run after it,
    // not the transition React Router shows the address in.
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
    const ask = (field: string) => flushSync(() => hook.result.current[1]({ field }, 'replace'));
    const microtasks = async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    };
    try {
      ask('$.a');
      await microtasks();
      expect(hook.result.current[0].field).toBe('$.a');
      ask('$.b');
      await microtasks();
      expect(hook.result.current[0].field).toBe('$.b');
      // Back to $.a before its address arrived: the last word is the person's.
      ask('$.a');
      await microtasks();
      expect(hook.result.current[0].field).toBe('$.a');
      seen.fields.length = 0;
      await waitFor(() => expect(new URLSearchParams(seen.location!.search).get('field')).toBe('$.a'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = actEnvironment;
    }
    expect(seen.fields.every((field) => field === '$.a')).toBe(true);
    expect(new URLSearchParams(seen.location!.search).get('entityName')).toBe('order');

    act(() => hook.result.current[1]({ field: '$.c' }));
    expect(hook.result.current[0].field).toBe('$.c');
    act(() => seen.back!());
    expect(hook.result.current[0].field).toBe('$.a');
  });
});
