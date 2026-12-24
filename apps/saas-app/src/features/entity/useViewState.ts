import { useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import { UNSAFE_DataRouterContext, useNavigate } from 'react-router-dom';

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

/** The data router of the app, whose state is current the moment a navigation is done. */
function useRouter() {
  const context = useContext(UNSAFE_DataRouterContext);
  if (!context) throw new Error('useViewState needs a data router');
  return context.router;
}

/**
 * The view state in the search parameters `v`, `field`, `with`, `view=json`
 * and `alone`. Every other parameter stays as it is. A change pushes a new
 * history entry unless `replace` is asked for, and nothing happens when
 * nothing changes.
 *
 * It follows the router's own location, at once, not the location React
 * Router renders in a transition a frame or more later. The arrow keys move
 * the selection at once: with the rendered location the side panel and its
 * Copy path showed and copied the field selected before, an address arriving
 * late took the selection back, and a change built from it could undo a newer
 * one. Back and links count the moment they are done, like a change made here.
 */
export function useViewState(): [ViewState, (change: Partial<ViewState>, how?: 'push' | 'replace') => void] {
  const router = useRouter();
  const search = useSyncExternalStore(router.subscribe, () => router.state.location.search);
  const navigate = useNavigate();

  const state = useMemo<ViewState>(() => {
    const params = new URLSearchParams(search);
    const read: ViewState = { view: params.get('view') === 'json' ? 'json' : 'tree' };
    for (const [key, name] of Object.entries(PARAMS) as [Named, string][]) {
      const value = params.get(name);
      if (value) read[key] = value;
    }
    return read;
  }, [search]);

  const change = useCallback(
    (next: Partial<ViewState>, how: 'push' | 'replace' = 'push') => {
      // From the address as it is now, also after another change in the same event.
      const params = new URLSearchParams(router.state.location.search);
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
      void navigate({ search: `?${out.toString()}` }, { replace: how === 'replace' });
    },
    [router, navigate],
  );

  return [state, change];
}
