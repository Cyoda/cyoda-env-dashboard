import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import userEvent from '@testing-library/user-event';
import type { WorkflowDiagramProps } from '../graph/WorkflowDiagram';
import { placeOf } from '../../addresses';
import { countByState } from '../../api/entityStats';
import { readFindRequest } from '../../api/instances/findRequest';
import { WorkflowReadOnly } from './WorkflowReadOnly';
import { getWorkflowGateway } from '../../api/workflows';
import { parseKeepingNumbers } from '../../api/exactJson';
import { WorkflowNotFoundError } from '../../api/workflows/errors';

vi.mock('../../api/workflows', async () => {
  const actual = await vi.importActual<any>('../../api/workflows');
  return { ...actual, getWorkflowGateway: vi.fn() };
});
vi.mock('../../api/entityStats', () => ({ countByState: vi.fn() }));
vi.mock('../graph/WorkflowDiagram', () => ({
  default: ({ doc, counts, onStateChosen }: WorkflowDiagramProps) => (
    <div data-testid="graph">
      {Object.keys(doc.states).map((state) => (
        <button key={state} onClick={() => onStateChosen?.(state)}>{`${state} ${counts?.[state] ?? '-'}`}</button>
      ))}
      <button onClick={() => onStateChosen?.(undefined)}>a transition</button>
    </div>
  ),
}));

let arrivedWith: unknown;
const Location: React.FC = () => {
  const { pathname, search, state } = useLocation();
  arrivedWith = state;
  return <div data-testid="location">{pathname + search}</div>;
};

const ORDERS = { entityName: 'Orders', modelVersion: 1 };
/** The page as the routes show it: the name of the workflow comes from the address. */
const AtWorkflow = () => <WorkflowReadOnly modelRef={ORDERS} name={placeOf(useLocation().pathname).workflow!} />;

function renderAt(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/models/:name/:version/workflows/:workflow" element={<AtWorkflow />} />
            <Route path="*" element={<Location />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </App>,
  );
}

/**
 * A workflow as cyoda-go 0.9.1 exports it: numbers that a JavaScript number
 * would change, a processor without attachEntity (the export leaves out a
 * false), states in cyoda-go's order and fields the forms never knew.
 */
const exported = [
  '{"version":"1.5","name":"wf","desc":"All fields","initialState":"open","active":true,',
  '"annotations":{"label":"Orders","limit":1.0},"x-extra":"workflow",',
  '"states":{"done":{},"open":{"transitions":[',
  '{"name":"approve","next":"done","manual":true,',
  '"criterion":{"type":"simple","jsonPath":"$.id","operator":"BETWEEN","value":[12345678901234567890,10.50]},',
  '"processors":[{"type":"externalized","name":"notify","config":{"calculationNodesTags":"mail"}}]},',
  '{"name":"expire","next":"done","manual":false,"schedule":{"delayMs":86400000}}]}}}',
].join('');

/**
 * What the page shows and exports: the export with attachEntity false written
 * out where cyoda-go left it out, so that the file imports back to what is
 * stored (an import without it stores true).
 */
const shownJson = exported.replace('"config":{"calculationNodesTags":"mail"}', '"config":{"attachEntity":false,"calculationNodesTags":"mail"}');

const makeGateway = () => ({
  loadWorkflow: vi.fn().mockImplementation(async () => parseKeepingNumbers(exported)),
  listWorkflows: vi.fn(),
});

/** jsdom's Blob has no text(). */
const read = (blob: Blob) => new Promise<string>((resolve) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.readAsText(blob);
});

/** The JSON shown, without the line breaks and indents it was laid out with. */
const compact = (shown: string) => shown.replace(/\n */g, '').replace(/": /g, '":');

describe('WorkflowReadOnly: a workflow is shown, not edited', () => {
  let gw: ReturnType<typeof makeGateway>;
  beforeEach(() => {
    vi.clearAllMocks();
    gw = makeGateway();
    vi.mocked(countByState).mockReturnValue(new Promise(() => {}));
    vi.mocked(getWorkflowGateway).mockReturnValue(gw as unknown as ReturnType<typeof getWorkflowGateway>);
  });
  // jsdom has neither, so they are put in for a test and taken out again after it.
  const { createObjectURL, revokeObjectURL } = URL;
  afterEach(() => {
    vi.restoreAllMocks();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
  });

  it('shows the graph of the workflow it opens', async () => {
    renderAt('/models/Orders/1/workflows/wf');
    expect(await screen.findByTestId('graph')).toHaveTextContent('done -open -');
    expect(gw.loadWorkflow).toHaveBeenCalledWith({ entityName: 'Orders', modelVersion: 1 }, 'wf');
    expect(screen.getByRole('heading', { name: 'wf' })).toBeInTheDocument();
  });

  it('shows how many entities are in each state, and leads to those of the chosen one', async () => {
    vi.mocked(countByState).mockResolvedValue({ open: 640 });
    renderAt('/models/Orders/1/workflows/wf');
    expect(await screen.findByText(/all entities of Orders\.1 in each state, whichever workflow/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'open 640' }));
    expect(countByState).toHaveBeenCalledWith({ entityName: 'Orders', modelVersion: 1 }, undefined);
    expect(screen.getByRole('status')).toHaveTextContent('open 640 entities.');
    await userEvent.click(screen.getByRole('link', { name: 'Show the entities in open' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/models/Orders/1/entities');
    expect(readFindRequest(arrivedWith)?.conditions).toEqual([
      { text: 'state = open', condition: { type: 'lifecycle', field: 'state', operatorType: 'EQUALS', value: 'open' } },
    ]);
  });

  it('offers no entities of a state that has none, nor after a transition is chosen', async () => {
    vi.mocked(countByState).mockResolvedValue({ open: 1 });
    renderAt('/models/Orders/1/workflows/wf');
    await screen.findByRole('button', { name: 'open 1' });
    await userEvent.click(screen.getByRole('button', { name: /^done/ }));
    expect(screen.getByRole('status')).toHaveTextContent('done 0 entities.');
    expect(screen.queryByRole('link', { name: /Show the entities/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'open 1' }));
    expect(screen.getByRole('link', { name: 'Show the entities in open' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'a transition' }));
    expect(screen.queryByRole('link', { name: /Show the entities/ })).toBeNull();
  });

  it('still shows the diagram when the entities cannot be counted, and tries again', async () => {
    vi.mocked(countByState).mockRejectedValueOnce(new Error('down')).mockResolvedValue({ open: 2 });
    renderAt('/models/Orders/1/workflows/wf');
    expect(await screen.findByText(/could not be counted/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'open -' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'open 2' })).toBeInTheDocument();
  });

  it('shows the JSON as cyoda-go exported it, with the attachEntity false it leaves out written out', async () => {
    expect(shownJson).not.toBe(exported);
    renderAt('/models/Orders/1/workflows/wf');
    await userEvent.click(await screen.findByText('JSON'));
    const shown = screen.getByTestId('workflow-json').textContent!;
    expect(compact(shown)).toBe(shownJson);
    expect(shown).toContain('"limit": 1.0');
    expect(shown).toContain('12345678901234567890');
  });

  it('has no form, no Save and nothing to add or discard', async () => {
    renderAt('/models/Orders/1/workflows/wf');
    await screen.findByTestId('graph');
    await userEvent.click(screen.getByText('JSON'));
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Discard/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Add transition/)).not.toBeInTheDocument();
  });

  it('exports the workflow as a file of the JSON shown', async () => {
    const files: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => { files.push(blob); return 'blob:workflow'; });
    URL.revokeObjectURL = vi.fn();
    const downloads: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ href: this.href, download: this.download });
    });

    renderAt('/models/Orders/1/workflows/wf');
    await userEvent.click(await screen.findByRole('button', { name: /Export/ }));

    expect(downloads).toEqual([{ href: 'blob:workflow', download: 'wf.json' }]);
    expect(files).toHaveLength(1);
    expect(files[0].type).toBe('application/json');
    expect(compact(await read(files[0]))).toBe(shownJson);
    // Revoked once the click has been handled, not during it.
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:workflow'));
  });

  it('revokes the download\'s address only after the click has been handled', async () => {
    const order: string[] = [];
    URL.createObjectURL = vi.fn(() => 'blob:workflow');
    URL.revokeObjectURL = vi.fn(() => { order.push('revoke'); });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => { order.push('click'); });
    renderAt('/models/Orders/1/workflows/wf');
    // fireEvent, unlike userEvent, gives timers no turn before the next line.
    fireEvent.click(await screen.findByRole('button', { name: /Export/ }));
    expect(order).toEqual(['click']);
    await waitFor(() => expect(order).toEqual(['click', 'revoke']));
  });

  it('names the browser tab after the model and the workflow', async () => {
    renderAt('/models/Orders/1/workflows/wf');
    await screen.findByTestId('graph');
    expect(document.title).toBe('Orders 1 · wf');
  });

  it('says so when the model has no such workflow, with the way to its workflows', async () => {
    gw.loadWorkflow.mockRejectedValue(new WorkflowNotFoundError('Orders', 1, 'new'));
    renderAt('/models/Orders/1/workflows/new');
    expect(await screen.findByText('Workflow "new" not found in model Orders v1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to workflows' })).toHaveAttribute('href', '/models/Orders/1/workflows');
  });
});
