/**
 * Workflow gateway barrel + factory. Callers (React Query hooks) call
 * `getWorkflowGateway()` every time: tests replace the factory.
 */

import { CloudWorkflowGateway } from './CloudWorkflowGateway';
import type { WorkflowGateway } from './WorkflowGateway';
import { CloudInstancesGateway } from './CloudInstancesGateway';
import type { InstancesGateway } from './InstancesGateway';

export type {
  ModelRef,
  WorkflowDoc,
  WorkflowSummary,
  TransitionDefinition,
  ProcessorDefinition,
  QueryCondition,
} from './workflowDocTypes';
export type { EntitySummary, EntityChange, AuditEvent } from './InstancesGateway';

export function getWorkflowGateway(): WorkflowGateway {
  return new CloudWorkflowGateway();
}

/** A factory, like getWorkflowGateway(), so that tests can replace the gateway. */
export function getInstancesGateway(): InstancesGateway {
  return new CloudInstancesGateway();
}
