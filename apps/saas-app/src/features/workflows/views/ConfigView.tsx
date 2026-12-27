/**
 * ConfigView — the JSON of a workflow, read-only.
 *
 * Spec: docs/superpowers/specs/2026-04-17-cloud-workflow-editor-layout-pivot.md §3.8
 */
import React from 'react';

export const ConfigView: React.FC<{ json: string }> = ({ json }) => (
  <pre data-testid="workflow-json" style={{
    background: 'transparent',
    padding: 12,
    borderRadius: 4,
    border: '1px solid var(--ant-color-border, #303030)',
    overflowX: 'auto',
    fontSize: 12,
    lineHeight: 1.4,
  }}>
    {json}
  </pre>
);
