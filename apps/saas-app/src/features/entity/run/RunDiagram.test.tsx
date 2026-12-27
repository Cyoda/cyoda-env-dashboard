import React, { type ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { WorkflowDiagramProps } from '../../graph/WorkflowDiagram';
import { RunDiagram } from './RunDiagram';

const captured: { props?: WorkflowDiagramProps } = {};
vi.mock('../../graph/WorkflowDiagram', () => ({
  default: (props: WorkflowDiagramProps) => {
    captured.props = props;
    return <div data-testid="graph-stub" />;
  },
}));

const doc = { version: '1.0', name: 'wf', initialState: 'A', states: { A: { transitions: [{ name: 'go', next: 'B', manual: true }] }, B: {} } };
const show = (props: Partial<ComponentProps<typeof RunDiagram>>) =>
  render(
    <MemoryRouter>
      <RunDiagram modelRef={{ entityName: 'Order & Co', modelVersion: 2 }} workflow={{ kind: 'ready', doc }} path={{ kind: 'none' }} named={[]} {...props} />
    </MemoryRouter>,
  );

beforeEach(() => { delete captured.props; });

describe('RunDiagram', () => {
  it('draws the workflow with the path and the mark', async () => {
    show({ path: { kind: 'path', states: ['A', 'B'] }, mark: { state: 'B', why: 'version' }, named: ['A', 'go', 'B'] });
    await screen.findByTestId('graph-stub');
    expect(captured.props!.doc).toBe(doc);
    expect(captured.props!.overlays).toMatchObject({ A: { label: 'start' }, B: { label: '1', marked: true } });
    expect(screen.queryByText(/as it is now/)).toBeNull();
  });

  it.each([
    [{ kind: 'loading' }, 'Loading…'],
    [{ kind: 'none' }, "This entity's model has no workflow."],
    [{ kind: 'no model' }, 'The entity names no model, so its workflow is not known.'],
    [{ kind: 'gone', name: 'old' }, 'The workflow old is no longer in this model. It may have been renamed or replaced.'],
  ] as const)('says it when there is nothing to draw: %o', (workflow, text) => {
    show({ workflow });
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByTestId('graph-stub')).toBeNull();
  });

  it('leads from a workflow that is gone to those of the model', () => {
    show({ workflow: { kind: 'gone', name: 'old' } });
    expect(screen.getByRole('link', { name: 'Workflows of this model' })).toHaveAttribute('href', '/workflows?entityName=Order+%26+Co&modelVersion=2');
  });

  it.each([
    ['guessed', 'The events of this entity do not name its workflow. This is a workflow of its model, which may not be the one the entity is in.'],
    ['guessed without events', 'The events could not be loaded; this is the first active workflow of the model, which may not be the one it runs in.'],
  ] as const)('says that it is a guess: %s', async (notice, text) => {
    show({ workflow: { kind: 'ready', doc, notice } });
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(await screen.findByTestId('graph-stub')).toBeInTheDocument();
  });

  it.each([
    [{ what: 'events' }, 'The events of this entity could not be loaded, so it is not known which workflow it runs in.'],
    [{ what: 'workflows' }, 'The workflows of this model could not be loaded.'],
    [{ what: 'workflow', name: 'wf' }, 'The workflow wf could not be loaded.'],
  ] as const)('says what failed, and tries again: %o', (what, text) => {
    const retry = vi.fn();
    show({ workflow: { kind: 'failed', ...what, retry } });
    expect(screen.getByText(text)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('names once what the workflow no longer has, the marked state and the path included', () => {
    show({ named: ['A', 'OLD', 'go', 'constructor', 'OLD'], mark: { state: 'OLD2', why: 'version' }, path: { kind: 'path', states: ['OLD', 'B'] } });
    expect(screen.getByText('This is the workflow as it is now. It no longer has: OLD, constructor, OLD2.')).toBeInTheDocument();
  });

  // In All versions the step may belong to a version of another workflow.
  it('does not say that it had the state of a chosen step before', () => {
    show({ mark: { state: 'ELSEWHERE', why: 'step' } });
    expect(screen.getByText('It has no state ELSEWHERE, the one at the chosen step.')).toBeInTheDocument();
    expect(screen.queryByText(/no longer/)).toBeNull();
  });

  it('does not say that a guessed workflow had it before', () => {
    show({ workflow: { kind: 'ready', doc, notice: 'guessed' }, named: ['OLD'] });
    expect(screen.getByText('It does not have: OLD.')).toBeInTheDocument();
    expect(screen.queryByText(/no longer/)).toBeNull();
  });
});
