/** The addresses of the dashboard's pages: the one place that writes and reads them. */
import type { ModelRef } from './api/workflows/workflowDocTypes';

/** The start page, with all models. */
export const MODELS = '/models';

/** The views of a model. */
export type Tab = 'schema' | 'workflows' | 'entities';

const modelAddress = (ref: ModelRef) => `${MODELS}/${encodeURIComponent(ref.entityName)}/${ref.modelVersion}`;

export function tabAddress(ref: ModelRef, tab: Tab): string {
  return `${modelAddress(ref)}/${tab}`;
}

export function workflowAddress(ref: ModelRef, workflow: string): string {
  return `${tabAddress(ref, 'workflows')}/${encodeURIComponent(workflow)}`;
}

/** Under its model, or `/entities/:id` while the model is not known. */
export function entityAddress(id: string, ref?: ModelRef): string {
  return `${ref ? tabAddress(ref, 'entities') : '/entities'}/${encodeURIComponent(id)}`;
}

/** What an address names. A part that cannot be read is missing. */
export interface Place {
  model?: ModelRef;
  tab?: Tab;
  workflow?: string;
  entityId?: string;
}

/** A segment as it was before it was encoded; undefined when there is none or it cannot be decoded. */
export function segment(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

/** The model of a name and a version as text; the rule for versions is the backend's (routes.go). */
export function readModel(name: string | null | undefined, version: string | null | undefined): ModelRef | undefined {
  return name && version && /^[1-9][0-9]{0,9}$/.test(version) ? { entityName: name, modelVersion: Number(version) } : undefined;
}

/**
 * Reads a pathname as the router has it, still encoded. It does not use the router's own parameters: those
 * turn `a%252Fb`, a model called `a%2Fb`, into `a/b`.
 */
export function placeOf(pathname: string): Place {
  const parts = pathname.split('/').slice(1);
  const place: Place = {};
  if (parts[0] === 'entities') {
    place.tab = 'entities';
    const id = segment(parts[1]);
    if (id !== undefined) place.entityId = id;
    return place;
  }
  if (parts[0] !== 'models') return place;
  const model = readModel(segment(parts[1]), parts[2]);
  if (model) place.model = model;
  const tab = parts[3];
  if (tab !== 'schema' && tab !== 'workflows' && tab !== 'entities') return place;
  place.tab = tab;
  // The schema has nothing below it.
  if (tab === 'schema') return place;
  const item = segment(parts[4]);
  if (item !== undefined) place[tab === 'workflows' ? 'workflow' : 'entityId'] = item;
  return place;
}

export function sameModel(a: ModelRef, b: ModelRef): boolean {
  return a.entityName === b.entityName && a.modelVersion === b.modelVersion;
}

/** "Order 1", as the bar and the browser tab write it. */
export function modelName(ref: ModelRef): string {
  return `${ref.entityName} ${ref.modelVersion}`;
}
