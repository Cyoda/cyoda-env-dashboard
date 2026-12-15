/**
 * The workflow documents of cyoda-go, as its workflow export and import carry
 * them. `cyoda help workflows` describes them, `cyoda help openapi yaml` prints
 * their schemas.
 */

/** Identifier of an entity model in cyoda-go. */
export interface ModelRef {
  entityName: string;
  modelVersion: number;
}

/** Import mode for the workflow/import endpoint. */
export type WorkflowImportMode = 'REPLACE' | 'ACTIVATE' | 'MERGE';

/** Execution mode of an externalized processor. */
export type ProcessorExecutionMode = 'SYNC' | 'ASYNC_SAME_TX' | 'ASYNC_NEW_TX' | 'COMMIT_BEFORE_DISPATCH';

/**
 * A condition tree (simple / group / function), `QueryConditionDto` in
 * cyoda-go's schemas. The fields differ per kind, so its shape is left open here.
 */
export type QueryCondition = Record<string, unknown>;

/** Externalized function configuration shared by externalized processors and function criteria. */
export interface ExternalizedFunctionConfig {
  attachEntity?: boolean;
  calculationNodesTags?: string;
  responseTimeoutMs?: number;
  retryPolicy?: string;
  context?: string;
  /** The processor may run more than once for one callout. */
  idempotent?: boolean;
  [key: string]: unknown;
}

/** Configuration for an externalized processor, extending the function config with async options. */
export interface ExternalizedProcessorConfig extends ExternalizedFunctionConfig {
  asyncResult?: boolean;
  crossoverToAsyncMs?: number;
}

/** Definition of a processor. cyoda-go knows no other type than "externalized". */
export interface ProcessorDefinition {
  type: 'externalized';
  name: string;
  executionMode?: ProcessorExecutionMode;
  /** With COMMIT_BEFORE_DISPATCH only. */
  startNewTxOnDispatch?: boolean;
  config?: ExternalizedProcessorConfig;
}

/** Definition of a state transition. */
export interface TransitionDefinition {
  name: string;
  next: string;
  manual: boolean;
  disabled?: boolean;
  processors?: ProcessorDefinition[];
  criterion?: QueryCondition;
  /** The transition fires by itself, at a time this sets. */
  schedule?: Record<string, unknown>;
}

/** Definition of a workflow state. */
export interface StateDefinition {
  transitions?: TransitionDefinition[];
}

/** A whole workflow, `WorkflowConfigurationDto` in cyoda-go's schemas. */
export interface WorkflowDoc {
  /**
   * Schema version of THIS workflow document (e.g. "1.0"). Distinct from
   * `ModelRef.modelVersion`, which is the version of the entity model the
   * workflow belongs to. Default `"1.0"` for new workflows.
   */
  version: string;
  name: string;
  desc?: string;
  initialState: string;
  active?: boolean;
  criterion?: QueryCondition;
  states: Record<string, StateDefinition>;
}

/**
 * A summary projection of WorkflowDoc, returned by listWorkflows.
 * Includes everything a workflow-list table needs without the per-state details.
 */
export interface WorkflowSummary {
  name: string;
  desc?: string;
  active?: boolean;
  initialState?: string;
  criterion?: QueryCondition;
}

/** Response shape of GET /model/{entityName}/{modelVersion}/workflow/export. */
export interface WorkflowExportResponse {
  entityName: string;
  modelVersion: number;
  workflows: WorkflowDoc[];
}

/** Body shape of POST /model/{entityName}/{modelVersion}/workflow/import. */
export interface WorkflowImportRequest {
  workflows: WorkflowDoc[];
  importMode?: WorkflowImportMode;
  /** Skip the check for cycles of automatic transitions. */
  allowCycles?: boolean;
}
