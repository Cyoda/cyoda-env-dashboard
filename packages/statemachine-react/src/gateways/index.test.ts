import { describe, it, expect } from 'vitest';
import { getWorkflowGateway } from './index';
import { CloudWorkflowGateway } from './CloudWorkflowGateway';

describe('getWorkflowGateway', () => {
  it('returns a CloudWorkflowGateway', () => {
    expect(getWorkflowGateway()).toBeInstanceOf(CloudWorkflowGateway);
  });

  it('returns a fresh instance per call (no cached singleton)', () => {
    expect(getWorkflowGateway()).not.toBe(getWorkflowGateway());
  });
});
