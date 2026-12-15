import { describe, it, expect } from 'vitest';
import { describeChanges, readWorkflowFile } from './importFile';
import type { WorkflowDoc } from '../../../api/workflows';

const file = (text: string) => new File([text], 'workflow.json', { type: 'application/json' });
const one = '{"version":"1.5","name":"orders","initialState":"Open","active":true,"states":{"Open":{}},"annotations":{"limit":1.0}}';

describe('readWorkflowFile', () => {
  it('reads a file of one workflow, keeping numbers as written', async () => {
    const doc = await readWorkflowFile(file(one));
    expect(doc.name).toBe('orders');
    expect(JSON.stringify(doc)).toBe(one);
  });

  it('reads an export or an import body with one workflow', async () => {
    expect((await readWorkflowFile(file(`{"entityName":"Order","modelVersion":1,"workflows":[${one}]}`))).name).toBe('orders');
    expect((await readWorkflowFile(file(`{"importMode":"MERGE","workflows":[${one}]}`))).name).toBe('orders');
  });

  it('refuses a file above 10 MiB before reading it', async () => {
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.json');
    await expect(readWorkflowFile(big)).rejects.toThrow('The file is larger than 10 MiB.');
  });

  it('refuses a file that is not JSON', async () => {
    await expect(readWorkflowFile(file('{"name": '))).rejects.toThrow(/^The file is not valid JSON: /);
  });

  it.each([
    ['1.0', 'The workflow\'s schema version is "1.0"; cyoda-go takes 1.1 to 1.5.'],
    ['1.6', 'The workflow\'s schema version is "1.6"; cyoda-go takes 1.1 to 1.5.'],
    ['2.0', 'The workflow\'s schema version is "2.0"; cyoda-go takes 1.1 to 1.5.'],
    ['1.10', 'The workflow\'s schema version is "1.10"; cyoda-go takes 1.1 to 1.5.'],
  ])('refuses schema version %s', async (version, message) => {
    await expect(readWorkflowFile(file(one.replace('"1.5"', `"${version}"`)))).rejects.toThrow(message);
  });

  it('takes the schema versions 1.1 to 1.5', async () => {
    for (const version of ['1.1', '1.2', '1.3', '1.4', '1.5']) {
      expect((await readWorkflowFile(file(one.replace('"1.5"', `"${version}"`)))).version).toBe(version);
    }
  });

  it('refuses a workflow without a schema version', async () => {
    await expect(readWorkflowFile(file('{"name":"w","initialState":"a","states":{"a":{}}}')))
      .rejects.toThrow('The workflow has no schema version; cyoda-go takes 1.1 to 1.5.');
  });

  it.each([
    ['[]', 'The file holds no workflow.'],
    ['{"workflows":[]}', 'The file holds 0 workflows; choose a file with one.'],
    [`{"workflows":[${one},${one}]}`, 'The file holds 2 workflows; choose a file with one.'],
    ['{"version":"1.5","states":{}}', 'The file holds no workflow.'],
    ['{"version":"1.5","name":"w"}', 'The file holds no workflow.'],
  ])('refuses %s', async (text, message) => {
    await expect(readWorkflowFile(file(text))).rejects.toThrow(message);
  });
});

const doc = (states: WorkflowDoc['states'], extra: Partial<WorkflowDoc> = {}): WorkflowDoc =>
  ({ version: '1.5', name: 'orders', initialState: 'Open', active: true, states, ...extra });
const t = (name: string, next: string, extra: object = {}) => ({ name, next, manual: true, ...extra });

describe('describeChanges', () => {
  it('says a workflow is new', () => {
    expect(describeChanges(undefined, doc({ Open: {} }))).toBe('new');
  });

  it('names states and transitions added and removed, and transitions changed', () => {
    const stored = doc({ Open: { transitions: [t('ship', 'Shipped'), t('cancel', 'Gone')] }, Shipped: {}, Gone: {} });
    const next = doc({ Open: { transitions: [t('ship', 'Done'), t('hold', 'Open')] }, Done: {}, Gone: {} });
    expect(describeChanges(stored, next)).toEqual({
      statesAdded: ['Done'],
      statesRemoved: ['Shipped'],
      transitionsAdded: ['Open: hold'],
      transitionsRemoved: ['Open: cancel'],
      transitionsChanged: ['Open: ship'],
      attachEntityChanged: [],
      criterionChanged: false,
    });
  });

  it('does not count what the export leaves out as a change', () => {
    const stored = doc({ Open: { transitions: [t('ship', 'Done')] }, Done: {} });
    const next = doc({ Open: { transitions: [t('ship', 'Done', { disabled: false, processors: [], criterion: null })] }, Done: { transitions: [] } });
    expect(describeChanges(stored, next)).toMatchObject({ transitionsChanged: [], statesAdded: [], statesRemoved: [] });
  });

  describe('attachEntity of a processor', () => {
    // cyoda-go 0.9.1 exports attachEntity only when it is true, and an import without it stores true.
    const p = (config?: object) => ({ type: 'externalized' as const, name: 'notify', ...(config ? { config } : {}) });
    const withProcessor = (processor: object) => doc({ Open: { transitions: [t('ship', 'Done', { processors: [processor] })] }, Done: {} });

    it('reads it as false where the stored workflow leaves it out, and as true where the file does', () => {
      const stored = withProcessor(p({ calculationNodesTags: 'mail' }));
      const file = withProcessor(p({ calculationNodesTags: 'mail' }));
      expect(describeChanges(stored, file)).toMatchObject({
        transitionsChanged: ['Open: ship'],
        attachEntityChanged: [{ transition: 'Open: ship', processor: 'notify', from: false, to: true }],
      });
    });

    it('sees no change in a file that writes out the false the stored workflow leaves out', () => {
      const stored = withProcessor(p({ calculationNodesTags: 'mail' }));
      const file = withProcessor(p({ attachEntity: false, calculationNodesTags: 'mail' }));
      expect(describeChanges(stored, file)).toMatchObject({ transitionsChanged: [], attachEntityChanged: [] });
    });

    it('reads a processor without settings the same way on each side', () => {
      expect(describeChanges(withProcessor(p({})), withProcessor(p()))).toMatchObject({
        attachEntityChanged: [{ transition: 'Open: ship', processor: 'notify', from: false, to: true }],
      });
      expect(describeChanges(withProcessor(p({ attachEntity: true })), withProcessor(p()))).toMatchObject({
        transitionsChanged: [], attachEntityChanged: [],
      });
    });

    it('names a change from true to false', () => {
      const stored = withProcessor(p({ attachEntity: true }));
      expect(describeChanges(stored, withProcessor(p({ attachEntity: false })))).toMatchObject({
        attachEntityChanged: [{ transition: 'Open: ship', processor: 'notify', from: true, to: false }],
      });
    });

    it('does not take the order of the settings for a change', () => {
      const stored = withProcessor(p({ calculationNodesTags: 'mail', retryPolicy: 'FIXED' }));
      const file = withProcessor(p({ retryPolicy: 'FIXED', attachEntity: false, calculationNodesTags: 'mail' }));
      expect(describeChanges(stored, file)).toMatchObject({ transitionsChanged: [], attachEntityChanged: [] });
    });
  });

  it('says when the criterion or active changes', () => {
    const stored = doc({ Open: {} });
    const next = doc({ Open: {} }, { active: false, criterion: { type: 'simple', jsonPath: '$.k', operatorType: 'EQUALS', value: 1 } });
    expect(describeChanges(stored, next)).toMatchObject({ criterionChanged: true, active: { from: true, to: false } });
    expect(describeChanges(next, { ...next, active: undefined })).toMatchObject({ active: { from: false, to: true } });
  });
});
