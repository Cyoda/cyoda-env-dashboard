/**
 * Reads the workflows of an entity model. A workflow's name identifies it within
 * its model. Both calls need a model; null, before one is selected, is refused.
 *
 * Writing is separate: every change is checked first (runCheck.ts) and written
 * with importWorkflows() of CloudWorkflowGateway.ts.
 */

import type { ModelRef, WorkflowDoc, WorkflowSummary } from './workflowDocTypes';

export interface WorkflowGateway {
  /** List all workflows for the given model. */
  listWorkflows(modelRef: ModelRef | null): Promise<WorkflowSummary[]>;

  /** Load a full workflow document by name within the given model. */
  loadWorkflow(modelRef: ModelRef | null, name: string): Promise<WorkflowDoc>;
}
