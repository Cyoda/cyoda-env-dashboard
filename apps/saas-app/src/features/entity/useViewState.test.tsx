import React from 'react';
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, type Location } from 'react-router-dom';
import { useViewState } from './useViewState';

function setup(url: string) {
  const seen: { location?: Location; back?: () => void } = {};
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
  );
  const hook = renderHook(
    () => {
      seen.location = useLocation();
      const navigate = useNavigate();
      seen.back = () => navigate(-1);
      return useViewState();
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
});
