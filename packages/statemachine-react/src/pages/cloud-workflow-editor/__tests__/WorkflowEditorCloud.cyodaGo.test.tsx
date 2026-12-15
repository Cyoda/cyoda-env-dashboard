import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import userEvent from '@testing-library/user-event';
import { HelperErrors } from '@cyoda/http-api-react';
import { WorkflowEditorCloud } from '../WorkflowEditorCloud';
import { getWorkflowGateway } from '../../../gateways';
import { parseKeepingNumbers } from '../../../gateways/exactJson';

vi.mock('../../../gateways', async () => {
  const actual = await vi.importActual<any>('../../../gateways');
  return { ...actual, getWorkflowGateway: vi.fn() };
});
vi.mock('../useDirtyGuard', () => ({ useDirtyGuard: vi.fn() }));
vi.mock('../../../components/GraphicalStateMachine', () => ({
  GraphicalStateMachine: () => <div data-testid="graphical-state-machine-stub" />,
}));

function renderAt(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/workflow/:entityName/:modelVersion/:workflowName" element={<WorkflowEditorCloud />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </App>,
  );
}

/**
 * Every field `cyoda help workflows` of cyoda-go 0.9.1 names, numbers that a
 * JavaScript number would change, states not in alphabetical order, and an
 * unknown field ("x-extra") on the workflow, a state, a transition, a
 * processor, its config, a schedule and a criterion.
 */
const exported = [
  '{"version":"1.5","name":"wf","desc":"All fields","initialState":"open","active":true,',
  '"annotations":{"label":"Orders","limit":1.0},',
  '"criterion":{"type":"function","function":{"name":"pick","config":{"attachEntity":false,"calculationNodesTags":"sel","responseTimeoutMs":5000,"retryPolicy":"NONE","context":"c"},',
  '"criterion":{"type":"lifecycle","field":"state","operatorType":"NOT_NULL","x-extra":1}}},',
  '"criterionAnnotations":{"displayName":"Selector"},"x-extra":"workflow",',
  '"states":{"open":{"annotations":{"ui":{"x":10}},"x-extra":"state","transitions":[',
  '{"name":"approve","next":"done","manual":true,"disabled":false,"annotations":{"color":"green"},',
  '"criterion":{"type":"group","operator":"AND","conditions":[',
  '{"type":"simple","jsonPath":"$.amount","operatorType":"GREATER_THAN","value":1.0,"x-extra":true},',
  '{"type":"simple","jsonPath":"$.id","operator":"BETWEEN","value":[12345678901234567890,12345678901234567891]},',
  '{"type":"array","jsonPath":"$.tags[*]","operation":"EQUALS","values":["a",null]},',
  '{"type":"group","operator":"NOT","conditions":[{"type":"function","function":{"name":"check","criterion":{"type":"simple","jsonPath":"$.vip","operatorType":"EQUALS","value":true}}}]}]},',
  '"criterionAnnotations":{"displayName":"Big enough"},',
  '"processors":[{"type":"externalized","name":"notify","executionMode":"COMMIT_BEFORE_DISPATCH","startNewTxOnDispatch":true,"annotations":{"displayName":"Notify"},',
  '"config":{"attachEntity":true,"calculationNodesTags":"mail","responseTimeoutMs":30000,"retryPolicy":"FIXED","context":"ctx","asyncResult":false,"x-extra":"config"},"x-extra":"processor"}],',
  '"x-extra":"transition"},',
  '{"name":"expire","next":"done","manual":false,"schedule":{"delayMs":86400000,"timeoutMs":0,"x-extra":"schedule"}},',
  '{"name":"escalate","next":"done","manual":false,"schedule":{"function":{"name":"when","resultKind":"Schedule","calculationNodesTags":"esc","attachEntity":true,"context":"","responseTimeoutMs":1000,"retryPolicy":"NONE"}}}]},',
  '"done":{}}}',
].join('');

const makeGateway = (overrides: Record<string, unknown> = {}) => ({
  loadWorkflow: vi.fn().mockImplementation(async () => parseKeepingNumbers(exported)),
  saveWorkflow: vi.fn().mockResolvedValue({ key: 'wf' }),
  copyWorkflow: vi.fn(), deleteWorkflow: vi.fn(), renameWorkflow: vi.fn(), listWorkflows: vi.fn(),
  ...overrides,
});

// No delay between keys, and queries by text or label: roles with names are slow on a page this big.
const user = userEvent.setup({ delay: null });

async function openEditor(gw: ReturnType<typeof makeGateway>) {
  vi.mocked(getWorkflowGateway).mockReturnValue(gw as any);
  renderAt('/workflow/Orders/1/wf');
  await screen.findByText(/Workflow settings/);
}

describe('WorkflowEditorCloud on cyoda-go', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VITE_FEATURE_FLAG_IS_CYODA_GO', 'true');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('loses nothing: after an edit in each form, the saved workflow is the loaded one with these edits only', async () => {
    const gw = makeGateway();
    await openEditor(gw);

    // Workflow settings
    await user.type(screen.getByLabelText('Description'), '.');
    // Transition
    await user.click(within(screen.getByText('approve').closest('tr')!).getByText('Edit'));
    const drawer = (await screen.findByText('Edit transition')).closest('.ant-drawer-content') as HTMLElement;
    await user.type(within(drawer).getByDisplayValue('approve'), '-it');
    // Processor
    await user.click(within(drawer).getByLabelText('Idempotent'));
    // Criterion
    const path = within(drawer).getByDisplayValue('$.amount');
    await user.clear(path);
    await user.type(path, '$.total');
    await user.click(within(drawer).getByText('Done'));

    await user.click(screen.getByText('Save'));
    await waitFor(() => expect(gw.saveWorkflow).toHaveBeenCalledTimes(1));

    const expected = exported
      .replace('"desc":"All fields"', '"desc":"All fields."')
      .replace('"name":"approve"', '"name":"approve-it"')
      .replace('"jsonPath":"$.amount"', '"jsonPath":"$.total"')
      .replace('"x-extra":"config"}', '"x-extra":"config","idempotent":true}');
    const [modelRef, saved, mode] = gw.saveWorkflow.mock.calls[0];
    expect(modelRef).toEqual({ entityName: 'Orders', modelVersion: 1 });
    expect(mode).toBe('MERGE');
    expect(JSON.stringify(saved)).toBe(expected);
  });

  const cycle = Object.assign(new Error('Request failed with status code 400'), {
    isAxiosError: true,
    response: {
      status: 400,
      data: {
        detail: 'VALIDATION_FAILED: workflow "poll": infinite loop detected: a -> b -> a via unguarded automated transitions',
        properties: { errorCode: 'VALIDATION_FAILED' },
      },
    },
  });

  const saveAfterAnEdit = async () => {
    await user.type(screen.getByLabelText('Description'), '.');
    await user.click(screen.getByText('Save'));
  };
  let handler: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    handler = vi.spyOn(HelperErrors, 'handler').mockImplementation(() => {});
  });
  const question = async () => (await screen.findByText('Save with the cycle')).closest('.ant-modal-content') as HTMLElement;

  it('when cyoda-go finds a cycle, asks, and saves with the cycle allowed', async () => {
    const gw = makeGateway({ saveWorkflow: vi.fn().mockRejectedValueOnce(cycle).mockResolvedValueOnce({ key: 'wf' }) });
    await openEditor(gw);
    await saveAfterAnEdit();

    const dialog = await question();
    expect(within(dialog).getByText(/workflow "poll": infinite loop detected/)).toBeInTheDocument();
    await user.click(within(dialog).getByText('Save with the cycle'));

    await waitFor(() => expect(gw.saveWorkflow).toHaveBeenCalledTimes(2));
    // The question replaces the usual error message of the first try.
    expect(gw.saveWorkflow.mock.calls[0][3]).toEqual({ quiet: true });
    expect(handler).not.toHaveBeenCalled();
    expect(gw.saveWorkflow.mock.calls[1][3]).toEqual({ allowCycles: true });
    expect(await screen.findByText('Workflow saved')).toBeInTheDocument();
  });

  it('when cyoda-go finds a cycle and the person keeps editing, saves nothing', async () => {
    const gw = makeGateway({ saveWorkflow: vi.fn().mockRejectedValueOnce(cycle) });
    await openEditor(gw);
    await saveAfterAnEdit();

    await user.click(within(await question()).getByText('Keep editing'));

    await waitFor(() => expect(screen.queryByText('Save with the cycle')).not.toBeInTheDocument());
    expect(gw.saveWorkflow).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Save').closest('button')).toBeEnabled();
  });

  it('does not ask when cyoda-go refuses for another reason', async () => {
    const other = { ...cycle, response: { ...cycle.response, data: { detail: 'VALIDATION_FAILED: empty processor name is not allowed' } } };
    const gw = makeGateway({ saveWorkflow: vi.fn().mockRejectedValueOnce(Object.assign(new Error('Request failed with status code 400'), other)) });
    await openEditor(gw);
    await saveAfterAnEdit();

    await waitFor(() => expect(gw.saveWorkflow).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Save with the cycle')).not.toBeInTheDocument();
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ response: other.response }));
  });
});
