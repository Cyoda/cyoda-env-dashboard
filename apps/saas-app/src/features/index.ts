/**
 * The screens of the dashboard, which the routes load together, after the
 * login page, and the pieces the routes give one feature from another:
 * features do not import each other.
 */
export { Workflows } from './workflows/Workflows';
export { WorkflowReadOnly } from './workflows/WorkflowReadOnly';
export { Instances } from './instances/Instances';
export { InstanceDetail } from './instances/InstanceDetail';
export { EntityPage } from './entity/EntityPage';
export { WorkflowPage } from './entity/WorkflowPage';
export { WorkflowEvents } from './entity/WorkflowEvents';
export { useResolvedWorkflowName } from './instances/useResolvedWorkflowName';
