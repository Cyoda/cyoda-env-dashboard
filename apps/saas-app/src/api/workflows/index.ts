/**
 * Workflow gateway barrel + factory. Callers (React Query hooks) call
 * `getWorkflowGateway()` every time: tests replace the factory.
 */

import { CloudWorkflowGateway } from './CloudWorkflowGateway';
import type { WorkflowGateway } from './WorkflowGateway';

export type {
  ModelRef,
  WorkflowDoc,
  WorkflowSummary,
  TransitionDefinition,
  ProcessorDefinition,
  QueryCondition,
} from './workflowDocTypes';

export function getWorkflowGateway(): WorkflowGateway {
  return new CloudWorkflowGateway();
}
