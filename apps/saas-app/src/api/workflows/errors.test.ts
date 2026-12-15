import { describe, it, expect } from 'vitest';
import { WorkflowNotFoundError } from './errors';

describe('workflow gateway errors', () => {
  it('WorkflowNotFoundError names the workflow and its model', () => {
    const err = new WorkflowNotFoundError('Customer', 1, 'Premium');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('WorkflowNotFoundError');
    expect(err).toMatchObject({ entityName: 'Customer', modelVersion: 1, workflowName: 'Premium' });
    expect(err.message).toBe('Workflow "Premium" not found in model Customer v1');
  });
});
