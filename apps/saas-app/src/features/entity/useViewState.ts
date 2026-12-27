import { useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
// UNSAFE_DataRouterContext: no public API gives the router's location before React renders it, and the page
// needs a data router anyway (useBlocker). UNSAFE_ exports are outside semver; the lockfile pins
// react-router-dom, and the tests of this hook and of EntityPage catch an upgrade that changes it.
import { UNSAFE_DataRouterContext, useLocation, useNavigate } from 'react-router-dom';

import { entityAddress, placeOf, sameModel } from '../../addresses';
import type { ModelRef } from '../../api/workflows/workflowDocTypes';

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
  /** What the page shows: the entity's data, or its workflow with the audit. */
  show: 'data' | 'workflow';
}

const PARAMS = { version: 'v', field: 'field', compareWith: 'with', alone: 'alone' } as const;
type Named = keyof typeof PARAMS;

const stateOf = (state: unknown): Record<string, unknown> =>
  typeof state === 'object' && state !== null && !Array.isArray(state) ? (state as Record<string, unknown>) : {};

/**
 * The history state a view change keeps. The entry it replaces keeps all of it: the picks and the search
 * the page was opened from. A new entry keeps only that search, so that Back to entities still finds it.
 */
function kept(state: unknown, how: 'push' | 'replace'): unknown {
  if (how === 'replace') return state;
  const { from } = stateOf(state);
  return from === undefined ? null : { from };
}

/** The data router of the app, whose state is current the moment a navigation is done. */
function useRouter() {
  const context = useContext(UNSAFE_DataRouterContext);
  if (!context) throw new Error('useViewState needs a data router');
  return context.router;
}

/**
 * The view state in the search parameters `v`, `field`, `with`, `view=json`,
 * `alone` and `show=workflow`. Every other parameter stays as it is. A change pushes a new
 * history entry unless `replace` is asked for, and nothing happens when
 * nothing changes. The third function adds to the state of the history entry, in its place.
 *
 * It follows the router's own location, at once, not the location React
 * Router renders in a transition a frame or more later. The arrow keys move
 * the selection at once: with the rendered location the side panel and its
 * Copy path showed and copied the field selected before, an address arriving
 * late took the selection back, and a change built from it could undo a newer
 * one. Back and links count the moment they are done, like a change made here.
 */
export function useViewState(): [
  ViewState,
  (change: Partial<ViewState>, how?: 'push' | 'replace') => void,
  (state: Record<string, unknown>) => void,
] {
  const router = useRouter();
  const current = useSyncExternalStore(router.subscribe, () => router.state.location);
  // Once the router is on another page, this one shows its own address until it is gone, and changes nothing.
  // The page is that of an entity: its address may get another model meanwhile.
  const rendered = useLocation();
  const here = placeOf(rendered.pathname).entityId;
  const search = placeOf(current.pathname).entityId === here ? current.search : rendered.search;
  const navigate = useNavigate();

  const state = useMemo<ViewState>(() => {
    const params = new URLSearchParams(search);
    const read: ViewState = {
      view: params.get('view') === 'json' ? 'json' : 'tree',
      show: params.get('show') === 'workflow' ? 'workflow' : 'data',
    };
    for (const [key, name] of Object.entries(PARAMS) as [Named, string][]) {
      const value = params.get(name);
      if (value) read[key] = value;
    }
    return read;
  }, [search]);

  const change = useCallback(
    (next: Partial<ViewState>, how: 'push' | 'replace' = 'push') => {
      // From the address as it is now, also after another change in the same event.
      const now = router.state.location;
      if (placeOf(now.pathname).entityId !== here) return;
      const params = new URLSearchParams(now.search);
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
      if ('show' in next) {
        if (next.show === 'workflow') out.set('show', 'workflow');
        else out.delete('show');
      }
      if (out.toString() === params.toString()) return;
      void navigate({ pathname: now.pathname, search: `?${out.toString()}` }, { replace: how === 'replace', state: kept(now.state, how) });
    },
    [router, navigate, here],
  );

  const keep = useCallback(
    (more: Record<string, unknown>) => {
      const now = router.state.location;
      if (placeOf(now.pathname).entityId !== here) return;
      void navigate({ pathname: now.pathname, search: now.search, hash: now.hash }, { replace: true, state: { ...stateOf(now.state), ...more } });
    },
    [router, navigate, here],
  );

  return [state, change, keep];
}

/**
 * Puts the entity's own model into the address, in its place, when the address names none or another one. It
 * compares what the address names, not its text: a name encoded in another way is the same name.
 */
export function useOwnAddress(entityId: string, ref: ModelRef | undefined): void {
  const router = useRouter();
  const navigate = useNavigate();
  // An address the open page is led to later is looked at, too.
  const { pathname } = useLocation();
  useEffect(() => {
    const now = router.state.location;
    const place = placeOf(now.pathname);
    if (!ref || place.entityId !== entityId || (place.model && sameModel(place.model, ref))) return;
    void navigate({ pathname: entityAddress(entityId, ref), search: now.search, hash: now.hash }, { replace: true, state: now.state });
  }, [router, navigate, entityId, ref, pathname]);
}
