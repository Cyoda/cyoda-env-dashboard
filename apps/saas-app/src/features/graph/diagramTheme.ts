import type { WorkflowTheme } from '@cyoda/workflow-react';

/**
 * The dashboard's colours (main.scss) for the workflow editor, which takes hex values only. The colours of states
 * and transitions stay the editor's own, as they carry meaning.
 */
export const DIAGRAM_THEMES = {
  dark: {
    base: 'dark',
    colors: { canvas: '#1A2332', surface: '#243142', surfaceMuted: '#1E2A3A', text: '#F9FAFB', accent: '#00D4AA' },
  },
  light: {
    base: 'light',
    colors: { text: '#111827', textMuted: '#4B5563', accent: '#007A66' },
  },
} as const satisfies Record<string, WorkflowTheme>;
