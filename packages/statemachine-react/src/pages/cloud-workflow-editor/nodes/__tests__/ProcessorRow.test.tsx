import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { createWorkflowEditorStore } from '../../workflowEditorStore';
import { WorkflowEditorStoreContext } from '../../storeContext';
import { ProcessorRow } from '../ProcessorRow';
import type { WorkflowDoc } from '../../../../gateways';

const doc: WorkflowDoc = {
  version: '1.0', name: 'wf', initialState: 'draft',
  states: {
    draft: {
      transitions: [{
        name: 't', next: 'draft', manual: false,
        processors: [
          { type: 'externalized', name: 'p1', executionMode: 'SYNC' },
          { type: 'scheduled', name: 'p2', config: { delayMs: 1000, transition: 't' } },
        ],
      }],
    },
  },
};

function renderRow(idx: number, store: ReturnType<typeof createWorkflowEditorStore>) {
  return render(
    <App>
      <WorkflowEditorStoreContext.Provider value={store}>
        <ProcessorRow stateName="draft" transitionIndex={0} processorIndex={idx} />
      </WorkflowEditorStoreContext.Provider>
    </App>
  );
}

describe('ProcessorRow', () => {
  let store: ReturnType<typeof createWorkflowEditorStore>;
  beforeEach(() => { store = createWorkflowEditorStore(); store.getState().hydrate(doc); });

  it('renders externalized fields for an externalized processor', () => {
    renderRow(0, store);
    expect(screen.getByDisplayValue('p1')).toBeInTheDocument();
    // executionMode shown as a Select with value SYNC
    expect(screen.getByText('SYNC')).toBeInTheDocument();
  });

  it('renders scheduled fields for a scheduled processor', () => {
    renderRow(1, store);
    expect(screen.getByDisplayValue('1000')).toBeInTheDocument();
    expect(screen.getByDisplayValue('t')).toBeInTheDocument();
  });

  it('typing into name updates the store', async () => {
    renderRow(0, store);
    const input = screen.getByDisplayValue('p1');
    await userEvent.clear(input);
    await userEvent.type(input, 'renamed');
    expect(store.getState().current!.states.draft.transitions![0].processors![0].name).toBe('renamed');
  });
});

describe('ProcessorRow on cyoda-go', () => {
  const goDoc: WorkflowDoc = {
    version: '1.5', name: 'wf', initialState: 'draft',
    states: {
      draft: {
        transitions: [{
          name: 't', next: 'done', manual: true,
          processors: [
            { type: 'externalized', name: 'p1', config: { calculationNodesTags: 'tags', 'x-extra': 1 } as any },
            { type: 'externalized', name: 'p2', executionMode: 'COMMIT_BEFORE_DISPATCH', startNewTxOnDispatch: true },
          ],
        }],
      },
      done: {},
    },
  };
  let store: ReturnType<typeof createWorkflowEditorStore>;
  const processor = (i: number) => store.getState().current!.states.draft.transitions![0].processors![i] as any;

  beforeEach(() => {
    vi.stubEnv('VITE_FEATURE_FLAG_IS_CYODA_GO', 'true');
    store = createWorkflowEditorStore();
    store.getState().hydrate(goDoc);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('shows and sets idempotent; switching it off removes the key, which cyoda-go treats as false', async () => {
    renderRow(0, store);
    const idempotent = screen.getByRole('switch', { name: 'Idempotent' });
    expect(idempotent).not.toBeChecked();
    await userEvent.click(idempotent);
    expect(processor(0).config).toEqual({ calculationNodesTags: 'tags', 'x-extra': 1, idempotent: true });
    expect(screen.getByRole('switch', { name: 'Idempotent' })).toBeChecked();
    await userEvent.click(screen.getByRole('switch', { name: 'Idempotent' }));
    expect(processor(0).config).toEqual({ calculationNodesTags: 'tags', 'x-extra': 1 });
  });

  it('shows what cyoda-go does when a setting is left out', () => {
    renderRow(0, store);
    expect(screen.getByText('SYNC')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Attach entity' })).toBeChecked();
    expect(processor(0).executionMode).toBeUndefined();
  });

  it('offers COMMIT_BEFORE_DISPATCH and, with it, a new transaction on dispatch', async () => {
    renderRow(1, store);
    expect(screen.getByText('COMMIT_BEFORE_DISPATCH')).toBeInTheDocument();
    const newTx = screen.getByRole('switch', { name: 'Start a new transaction on dispatch' });
    expect(newTx).toBeChecked();
    await userEvent.click(newTx);
    expect(processor(1).startNewTxOnDispatch).toBe(false);
  });

  it('offers no new transaction on dispatch with another mode', () => {
    renderRow(0, store);
    expect(screen.queryByRole('switch', { name: 'Start a new transaction on dispatch' })).not.toBeInTheDocument();
  });
});
