import { HttpInstancesGateway } from './HttpInstancesGateway';
import type { InstancesGateway } from './InstancesGateway';

export type { EntitySummary, EntityChange, AuditEvent } from './InstancesGateway';
export { draftOf, readAskedField, writeAskedField, type AskedField } from './askedField';
export { allOf, readFindRequest, writeFindRequest, type FindRequest, type GroupCondition } from './findRequest';

/** A factory, like getWorkflowGateway(), so that tests can replace the gateway. */
export function getInstancesGateway(): InstancesGateway {
  return new HttpInstancesGateway();
}
export { META_SORT, readSort, sortable, sortParam, type Sort } from './sort';
