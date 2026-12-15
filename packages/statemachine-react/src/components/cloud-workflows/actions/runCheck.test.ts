import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CheckIncompleteError, WorkflowsChangedError, checkAction, writeChecked } from './runCheck';
import { importWorkflows, readStoredWorkflows } from '../../../gateways/CloudWorkflowGateway';
import { countByState } from '../../../gateways/entityStats';
import type { WorkflowDoc } from '../../../gateways';

vi.mock('../../../gateways/CloudWorkflowGateway', () => ({ readStoredWorkflows: vi.fn(), importWorkflows: vi.fn() }));
vi.mock('../../../gateways/entityStats', () => ({ countByState: vi.fn() }));

const model = { entityName: 'Order', modelVersion: 1 };
const kind = { type: 'simple', jsonPath: '$.kind', operatorType: 'EQUALS', value: 'review' };
const stored: WorkflowDoc[] = [
  { version: '1.5', name: 'reviewed', initialState: 'Open', active: true, criterion: kind, states: { Open: {}, Review: {} } },
  { version: '1.5', name: 'plain', initialState: 'Open', active: true, states: { Open: {} } },
];
/** An answer of cyoda-go that failed, as axios gives it. */
const failure = (status: number, detail: string) =>
  Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data: { detail } } });

describe('checkAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(readStoredWorkflows).mockResolvedValue(stored);
    vi.mocked(countByState).mockResolvedValue({ Open: 2, Review: 3 });
  });

  it('counts the entities each changed population holds, by state, and gives the verdict', async () => {
    const checked = await checkAction(model, { kind: 'deactivate', name: 'reviewed' });
    expect(countByState).toHaveBeenCalledTimes(1);
    expect(countByState).toHaveBeenCalledWith(model, undefined);
    expect(checked.verdict).toEqual({ refusals: [], stuck: [{ workflow: 'plain', state: 'Review', count: 3 }] });
    expect(checked.stored).toBe(stored);
    expect(importWorkflows).not.toHaveBeenCalled();
  });

  it('counts nothing for a refused action', async () => {
    vi.mocked(readStoredWorkflows).mockResolvedValue([stored[1]]);
    const checked = await checkAction(model, { kind: 'deactivate', name: 'plain' });
    expect(checked.verdict.refusals).toEqual([{ kind: 'no-active', already: false }]);
    expect(countByState).not.toHaveBeenCalled();
  });

  it('is not a pass when a count fails, and says why', async () => {
    vi.mocked(countByState).mockRejectedValue(failure(500, 'internal error, ticket 7'));
    const error = await checkAction(model, { kind: 'deactivate', name: 'reviewed' }).catch((e) => e);
    expect(error).toBeInstanceOf(CheckIncompleteError);
    expect(error.message).toBe('The check could not be completed: internal error, ticket 7');
  });

  it('is not a pass when the network fails', async () => {
    vi.mocked(countByState).mockRejectedValue(new Error('Network Error'));
    await expect(checkAction(model, { kind: 'deactivate', name: 'reviewed' })).rejects.toThrow('The check could not be completed: Network Error');
  });

  it('is not a pass when the workflows cannot be read', async () => {
    vi.mocked(readStoredWorkflows).mockRejectedValue(failure(503, 'cyoda-go is not reachable'));
    await expect(checkAction(model, { kind: 'activate', name: 'plain' })).rejects.toBeInstanceOf(CheckIncompleteError);
  });

  it('says when the workflow is gone', async () => {
    await expect(checkAction(model, { kind: 'activate', name: 'gone' })).rejects.toThrow('There is no workflow "gone" in this model any more.');
  });
});

describe('writeChecked', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(readStoredWorkflows).mockResolvedValue(stored);
    vi.mocked(countByState).mockResolvedValue({ Open: 2 });
    vi.mocked(importWorkflows).mockResolvedValue();
  });

  it('reads the workflows again and writes the one import when they are as checked', async () => {
    const checked = await checkAction(model, { kind: 'rename', name: 'plain', newName: 'basic' });
    vi.mocked(readStoredWorkflows).mockResolvedValue(JSON.parse(JSON.stringify(stored)));
    await writeChecked(checked);
    expect(readStoredWorkflows).toHaveBeenCalledTimes(2);
    expect(importWorkflows).toHaveBeenCalledWith(model, checked.plan.write);
  });

  it('stops and writes nothing when the workflows changed since the check', async () => {
    const checked = await checkAction(model, { kind: 'deactivate', name: 'reviewed' });
    vi.mocked(readStoredWorkflows).mockResolvedValue([stored[0], { ...stored[1], active: false }]);
    const error = await writeChecked(checked).catch((e) => e);
    expect(error).toBeInstanceOf(WorkflowsChangedError);
    expect(error.message).toBe('The workflows of this model changed since the check. Nothing was written. Check again.');
    expect(importWorkflows).not.toHaveBeenCalled();
  });

  it('writes nothing when the workflows cannot be read again', async () => {
    const checked = await checkAction(model, { kind: 'deactivate', name: 'reviewed' });
    vi.mocked(readStoredWorkflows).mockRejectedValue(new Error('Network Error'));
    await expect(writeChecked(checked)).rejects.toThrow('The workflows could not be read again before writing: Network Error. Nothing was written.');
    expect(importWorkflows).not.toHaveBeenCalled();
  });

  it('gives cyoda-go\'s reason when it refuses the import', async () => {
    const checked = await checkAction(model, { kind: 'deactivate', name: 'reviewed' });
    vi.mocked(importWorkflows).mockRejectedValue(failure(400, 'VALIDATION_FAILED: workflow "poll": infinite loop detected'));
    await expect(writeChecked(checked)).rejects.toThrow('cyoda-go did not take the change: VALIDATION_FAILED: workflow "poll": infinite loop detected');
  });
});
