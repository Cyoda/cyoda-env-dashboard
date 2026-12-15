import { CloudInstancesGateway } from './CloudInstancesGateway';
import type { InstancesGateway } from './InstancesGateway';

export type { EntitySummary, EntityChange, AuditEvent } from './InstancesGateway';

/** A factory, like getWorkflowGateway(), so that tests can replace the gateway. */
export function getInstancesGateway(): InstancesGateway {
  return new CloudInstancesGateway();
}
