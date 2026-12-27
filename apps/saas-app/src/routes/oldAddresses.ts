/** The addresses from before the model came first (2026-12): each leads to its page. */
import { entityAddress, MODELS, readModel, segment, tabAddress, workflowAddress, type Tab } from '../addresses';

function withQuery(pathname: string, params: URLSearchParams): string {
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/** The list of a model that was named in the query, or the start page without one. */
function ofModel(tab: Tab, params: URLSearchParams): string {
  const model = readModel(params.get('entityName'), params.get('modelVersion'));
  params.delete('entityName');
  params.delete('modelVersion');
  return withQuery(model ? tabAddress(model, tab) : MODELS, params);
}

/**
 * The path and query an old address has now; undefined for what is none. Also undefined for
 * `/workflow/:name/:version/new`: only the model's workflows tell where that leads.
 */
export function newAddress(pathname: string, search: string): string | undefined {
  const [page, ...parts] = pathname.split('/').slice(1);
  if (parts[parts.length - 1] === '') parts.pop();
  const params = new URLSearchParams(search);
  if (page === 'workflows' && parts.length === 0) return ofModel('workflows', params);
  if (page === 'instances' && parts.length === 0) return ofModel('entities', params);
  if (page === 'workflow' && parts.length === 3 && parts[2] !== 'new') {
    const model = readModel(segment(parts[0]), parts[1]);
    const name = segment(parts[2]);
    return withQuery(model && name !== undefined ? workflowAddress(model, name) : MODELS, params);
  }
  if (page === 'instances' && (parts.length === 1 || (parts.length === 2 && parts[1] === 'workflow'))) {
    const id = segment(parts[0]);
    if (id === undefined) return MODELS;
    if (parts.length === 1) return `${entityAddress(id)}${search}`;
    params.set('show', 'workflow');
    return withQuery(entityAddress(id), params);
  }
  return undefined;
}
