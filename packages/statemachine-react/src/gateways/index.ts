/**
 * Workflow gateway barrel + factory. Callers (React Query hooks) call
 * `getWorkflowGateway()` every time: tests replace the factory.
 */

import { CloudWorkflowGateway } from './CloudWorkflowGateway';
import type { WorkflowGateway } from './WorkflowGateway';
import { CloudInstancesGateway } from './CloudInstancesGateway';
import type { InstancesGateway } from './InstancesGateway';

export type { WorkflowGateway } from './WorkflowGateway';
export {
  MustHaveActiveWorkflowError,
  RenameIncompleteError,
  NotImplementedInLegacyError,
  TooManyEntityIdsError,
  WorkflowNotFoundError,
} from './errors';
export type {
  ModelRef,
  WorkflowDoc,
  WorkflowSummary,
  WorkflowImportMode,
  WorkflowExportResponse,
  WorkflowImportRequest,
  StateDefinition,
  TransitionDefinition,
  ProcessorDefinition,
  ExternalizedFunctionConfig,
  ExternalizedProcessorConfig,
  ScheduledTransitionConfig,
  ProcessorExecutionMode,
  QueryCondition,
} from './workflowDocTypes';
// Re-export from http-api-react so callers can import all gateway-related
// types from one place.
export type { EntityModelListItem } from '@cyoda/http-api-react';
export { CloudWorkflowGateway } from './CloudWorkflowGateway';

export function getWorkflowGateway(): WorkflowGateway {
  return new CloudWorkflowGateway();
}

export type { InstancesGateway, EntitySummary, EntityChange, InstancesPage, EntityEnvelopeResponse, AuditEvent, AuditEventsPage } from './InstancesGateway';

/** A factory, like getWorkflowGateway(), so that tests can replace the gateway. */
export function getInstancesGateway(): InstancesGateway {
  return new CloudInstancesGateway();
}

export { CloudInstancesGateway } from './CloudInstancesGateway';
