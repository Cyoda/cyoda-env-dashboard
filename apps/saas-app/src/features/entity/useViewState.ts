import { useCallback, useMemo, useState } from 'react';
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

/** Fields asked for that the address the router shows does not have yet, oldest first. */
interface Asked {
  /** The address these are pending against. */
  address: string;
  fields: (string | undefined)[];
}

/**
 * The view state in the search parameters `v`, `field`, `with`, `view=json`
 * and `alone`. Every other parameter stays as it is. A change pushes a new
 * history entry unless `replace` is asked for, and nothing happens when
 * nothing changes.
 *
 * The field is the one asked for last, at once. React Router shows a new
 * address in a transition, a frame or more later, while the arrow keys move
 * the selection at once: the side panel and its Copy path would show and copy
 * the field selected before, and an address arriving late would take the
 * selection back. An address showing a field asked for ends the wait for it
 * and those before it; any other address (Back, a link) ends every wait.
 * The other parameters change only with the address: leaving can be blocked
 * on them, never on a field.
 */
export function useViewState(): [ViewState, (change: Partial<ViewState>, how?: 'push' | 'replace') => void] {
  const [params, setParams] = useSearchParams();
  const address = params.toString();

  const [asked, setAsked] = useState<Asked>({ address, fields: [] });
  let fields = asked.fields;
  if (asked.address !== address) {
    const at = fields.lastIndexOf(params.get(PARAMS.field) || undefined);
    fields = at < 0 ? [] : fields.slice(at + 1);
    setAsked({ address, fields });
  }
  const waiting = fields.length > 0;
  const field = fields[fields.length - 1];

  // The address with the field asked for last.
  const latest = useMemo(() => {
    const out = new URLSearchParams(params);
    if (!waiting) return out;
    if (field) out.set(PARAMS.field, field);
    else out.delete(PARAMS.field);
    return out;
  }, [params, waiting, field]);

  const state = useMemo<ViewState>(() => {
    const read: ViewState = { view: latest.get('view') === 'json' ? 'json' : 'tree' };
    for (const [key, name] of Object.entries(PARAMS) as [Named, string][]) {
      const value = latest.get(name);
      if (value) read[key] = value;
    }
    return read;
  }, [latest]);

  const change = useCallback(
    (next: Partial<ViewState>, how: 'push' | 'replace' = 'push') => {
      const out = new URLSearchParams(latest);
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
      if (out.toString() === latest.toString()) return;
      const nextField = out.get(PARAMS.field) || undefined;
      if (nextField !== (latest.get(PARAMS.field) || undefined)) {
        setAsked((now) => ({ address: now.address, fields: [...now.fields, nextField] }));
      }
      setParams(out, { replace: how === 'replace' });
    },
    [latest, setParams],
  );

  return [state, change];
}
