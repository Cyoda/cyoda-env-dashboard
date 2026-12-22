/**
 * ConfigView — read-only pretty-printed JSON of a workflow. Numbers kept as
 * their text (api/exactJson.ts) are written as they were read.
 *
 * Spec: docs/superpowers/specs/2026-04-17-cloud-workflow-editor-layout-pivot.md §3.8
 */
import React from 'react';
import type { WorkflowDoc } from '../../../api/workflows';

export const ConfigView: React.FC<{ doc: WorkflowDoc }> = ({ doc }) => (
  <pre data-testid="workflow-json" style={{
    background: 'transparent',
    padding: 12,
    borderRadius: 4,
    border: '1px solid var(--ant-color-border, #303030)',
    overflowX: 'auto',
    fontSize: 12,
    lineHeight: 1.4,
  }}>
    {JSON.stringify(doc, null, 2)}
  </pre>
);
