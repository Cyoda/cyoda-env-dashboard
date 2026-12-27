import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { ConfigProvider, theme } from 'antd';
import type { WorkflowEditorProps } from '@cyoda/workflow-react';
import { parseKeepingNumbers } from '../../api/exactJson';
import type { WorkflowDoc } from '../../api/workflows/workflowDocTypes';

const editor = { props: undefined as WorkflowEditorProps | undefined, mounted: 0, fitted: 0 };
vi.mock('@cyoda/workflow-react', () => ({
  WorkflowEditor: (props: WorkflowEditorProps) => {
    editor.props = props;
    React.useEffect(() => { editor.mounted += 1; }, []);
    return <div data-testid="editor"><button title="Fit view" onClick={() => { editor.fitted += 1; }} /></div>;
  },
}));

import WorkflowDiagram, { layoutKey } from './WorkflowDiagram';

const ref = { entityName: 'Order', modelVersion: 2 };
const doc = parseKeepingNumbers(
  '{"version":"1.5","name":"wf","initialState":"open","active":true,"states":{"open":{"transitions":[{"name":"close","next":"done","manual":true}]},"done":{}}}',
) as WorkflowDoc;

describe('WorkflowDiagram', () => {
  beforeEach(() => {
    editor.props = undefined;
    editor.mounted = 0;
  });

  it('shows the workflow of cyoda-go locked, with a layout of its own per model', () => {
    render(<WorkflowDiagram modelRef={ref} doc={doc} />);
    const { document, mode, localStorageKey } = editor.props!;
    expect(mode).toBe('inspect');
    expect(document.session.workflows.map((w) => w.name)).toEqual(['wf']);
    // cyoda-go exports a state without transitions as {}.
    expect(Object.keys(document.session.workflows[0].states)).toEqual(['open', 'done']);
    expect(localStorageKey).toBe(layoutKey(ref, 'wf'));
    expect(layoutKey(ref, 'wf')).not.toBe(layoutKey({ ...ref, modelVersion: 1 }, 'wf'));
    expect(screen.queryByText(/may round numbers/)).toBeNull();
  });

  it('draws the workflow of a model whatever its name is, and starts anew for another model', () => {
    const { rerender } = render(<WorkflowDiagram modelRef={{ ...ref, entityName: 'Order 2 (EU)' }} doc={doc} />);
    expect(screen.queryByText('This workflow cannot be drawn.')).toBeNull();
    expect(editor.props!.document.session.workflows.map((w) => w.name)).toEqual(['wf']);
    rerender(<WorkflowDiagram modelRef={ref} doc={doc} />);
    expect(editor.mounted).toBe(2);
  });

  it('updates the counts without starting the editor again', () => {
    const { rerender } = render(<WorkflowDiagram modelRef={ref} doc={doc} />);
    rerender(<WorkflowDiagram modelRef={{ ...ref }} doc={structuredClone(doc)} counts={{ open: 5 }} />);
    expect(editor.props!.stateOverlays!.wf!.open).toEqual({ label: '5', labelDescription: '5 entities' });
    expect(editor.mounted).toBe(1);
  });

  it('shows the overlays it is given instead of the counts', () => {
    const named = (name: string) => <WorkflowDiagram modelRef={ref} doc={{ ...doc, name }} counts={{ open: 5 }} overlays={{ open: { label: 'start' } }} />;
    const { rerender } = render(named('wf'));
    expect(editor.props!.stateOverlays!.wf).toEqual({ open: { label: 'start' } });
    rerender(named('constructor'));
    expect(Object.keys(editor.props!.stateOverlays!)).toEqual(['constructor']);
  });

  it('fits the workflow into its room again when that changes, and not before', async () => {
    const frames = () => act(() => new Promise<void>((done) => { setTimeout(done, 100); }));
    editor.fitted = 0;
    const { rerender } = render(<WorkflowDiagram modelRef={ref} doc={doc} room="part" />);
    await frames();
    rerender(<WorkflowDiagram modelRef={ref} doc={doc} room="part" counts={{ open: 5 }} />);
    await frames();
    expect(editor.fitted).toBe(0);
    rerender(<WorkflowDiagram modelRef={ref} doc={doc} room="all" />);
    await frames();
    expect(editor.fitted).toBe(1);
    expect(editor.mounted).toBe(1);
  });

  it('follows the theme of the dashboard without starting the editor again', () => {
    const inTheme = (algorithm: typeof theme.darkAlgorithm) => (
      <ConfigProvider theme={{ algorithm }}><WorkflowDiagram modelRef={ref} doc={doc} /></ConfigProvider>
    );
    const { rerender } = render(inTheme(theme.darkAlgorithm));
    expect(editor.props!.theme).toMatchObject({ base: 'dark' });
    rerender(inTheme(theme.defaultAlgorithm));
    expect(editor.props!.theme).toMatchObject({ base: 'light' });
    expect(editor.mounted).toBe(1);
  });

  it('starts it again for another workflow', () => {
    const { rerender } = render(<WorkflowDiagram modelRef={ref} doc={doc} />);
    rerender(<WorkflowDiagram modelRef={ref} doc={{ ...doc, name: 'other' }} />);
    expect(editor.mounted).toBe(2);
  });

  it('names the chosen state, and nothing for any other choice', () => {
    const chosen = vi.fn();
    render(<WorkflowDiagram modelRef={ref} doc={doc} onStateChosen={chosen} />);
    const choose = editor.props!.onSelectionChange!;
    act(() => choose({ kind: 'state', workflow: 'wf', stateCode: 'open', nodeId: 'n' }));
    act(() => choose({ kind: 'transition', transitionUuid: 't' }));
    act(() => choose(null));
    expect(chosen.mock.calls).toEqual([['open'], [undefined], [undefined]]);
  });

  it('says that the details may round numbers when the workflow has such numbers', () => {
    render(<WorkflowDiagram modelRef={ref} doc={parseKeepingNumbers(JSON.stringify(doc).replace('"active":true', '"active":true,"annotations":{"n":1.0}')) as WorkflowDoc} />);
    expect(screen.getByText(/may round numbers/)).toBeInTheDocument();
  });

  it('says why a workflow cannot be drawn, instead of failing', () => {
    render(<WorkflowDiagram modelRef={ref} doc={{ ...doc, states: 'none' } as unknown as WorkflowDoc} />);
    expect(screen.getByText('This workflow cannot be drawn.')).toBeInTheDocument();
    expect(screen.queryByTestId('editor')).toBeNull();
  });
});
