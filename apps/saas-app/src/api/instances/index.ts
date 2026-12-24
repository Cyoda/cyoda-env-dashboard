import { HttpInstancesGateway } from './HttpInstancesGateway';
import type { InstancesGateway } from './InstancesGateway';

export type { EntitySummary, EntityChange, AuditEvent, FindRequest } from './InstancesGateway';

/** A factory, like getWorkflowGateway(), so that tests can replace the gateway. */
export function getInstancesGateway(): InstancesGateway {
  return new HttpInstancesGateway();
}
