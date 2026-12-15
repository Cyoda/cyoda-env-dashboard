/**
 * Typed errors raised by the workflow gateway.
 */

/**
 * Thrown when the model has no workflow of that name.
 */
export class WorkflowNotFoundError extends Error {
  constructor(
    public readonly entityName: string,
    public readonly modelVersion: number,
    public readonly workflowName: string
  ) {
    super(`Workflow "${workflowName}" not found in model ${entityName} v${modelVersion}`);
    this.name = 'WorkflowNotFoundError';
  }
}
