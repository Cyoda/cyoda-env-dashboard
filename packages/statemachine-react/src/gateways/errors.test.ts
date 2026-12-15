import { describe, it, expect } from 'vitest';
import { TooManyEntityIdsError, WorkflowNotFoundError } from './errors';

describe('gateway errors', () => {
  it('WorkflowNotFoundError names the workflow and its model', () => {
    const err = new WorkflowNotFoundError('Customer', 1, 'Premium');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('WorkflowNotFoundError');
    expect(err).toMatchObject({ entityName: 'Customer', modelVersion: 1, workflowName: 'Premium' });
    expect(err.message).toBe('Workflow "Premium" not found in model Customer v1');
  });

  it('TooManyEntityIdsError names the number of ids and the limit', () => {
    const err = new TooManyEntityIdsError(101);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('TooManyEntityIdsError');
    expect(err).toMatchObject({ count: 101, limit: 100 });
    expect(err.message).toContain('101 (limit: 100)');
  });
});
