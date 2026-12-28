import type { ModelRef } from './testModel';

/** The addresses a person sees, written out: the tests do not take them from the app's own code. */
export const schemaOf = (model: ModelRef): string => `/models/${model.entityName}/${model.modelVersion}/schema`;
export const workflowsOf = (model: ModelRef): string => `/models/${model.entityName}/${model.modelVersion}/workflows`;
export const workflowOf = (model: ModelRef, name: string): string => `${workflowsOf(model)}/${name}`;
export const entitiesOf = (model: ModelRef): string => `/models/${model.entityName}/${model.modelVersion}/entities`;
/** Where the page of an entity ends up, whichever address led to it. */
export const entityOf = (model: ModelRef, id: string): string => `${entitiesOf(model)}/${id}`;
