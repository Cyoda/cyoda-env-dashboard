import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

/** What the address says about the viewer. Entity values never go into it. */
export interface ViewState {
  /** Transaction id of the version shown; none for the latest. */
  version?: string;
  /** formatPath of the selected field. */
  field?: string;
  /** Transaction id of the version compared with. */
  compareWith?: string;
  view: 'tree' | 'json';
  /** formatPath of the part opened alone. */
  alone?: string;
}

const PARAMS = { version: 'v', field: 'field', compareWith: 'with', alone: 'alone' } as const;
type Named = keyof typeof PARAMS;

/**
 * The view state in the search parameters `v`, `field`, `with`, `view=json`
 * and `alone`. Every other parameter stays as it is. A change pushes a new
 * history entry unless `replace` is asked for, and nothing happens when
 * nothing changes.
 */
export function useViewState(): [ViewState, (change: Partial<ViewState>, how?: 'push' | 'replace') => void] {
  const [params, setParams] = useSearchParams();

  const state = useMemo<ViewState>(() => {
    const read: ViewState = { view: params.get('view') === 'json' ? 'json' : 'tree' };
    for (const [key, name] of Object.entries(PARAMS) as [Named, string][]) {
      const value = params.get(name);
      if (value) read[key] = value;
    }
    return read;
  }, [params]);

  const change = useCallback(
    (next: Partial<ViewState>, how: 'push' | 'replace' = 'push') => {
      const out = new URLSearchParams(params);
      for (const [key, name] of Object.entries(PARAMS) as [Named, string][]) {
        if (!(key in next)) continue;
        const value = next[key];
        if (value) out.set(name, value);
        else out.delete(name);
      }
      if ('view' in next) {
        if (next.view === 'json') out.set('view', 'json');
        else out.delete('view');
      }
      if (out.toString() === params.toString()) return;
      setParams(out, { replace: how === 'replace' });
    },
    [params, setParams],
  );

  return [state, change];
}
