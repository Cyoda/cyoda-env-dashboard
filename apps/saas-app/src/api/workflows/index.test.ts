import { describe, it, expect } from 'vitest';
import { getWorkflowGateway } from './index';
import { HttpWorkflowGateway } from './HttpWorkflowGateway';

describe('getWorkflowGateway', () => {
  it('returns an HttpWorkflowGateway', () => {
    expect(getWorkflowGateway()).toBeInstanceOf(HttpWorkflowGateway);
  });

  it('returns a fresh instance per call (no cached singleton)', () => {
    expect(getWorkflowGateway()).not.toBe(getWorkflowGateway());
  });
});
