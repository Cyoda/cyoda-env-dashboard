import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CloudWorkflowGateway, importWorkflows, readStoredWorkflows } from './CloudWorkflowGateway';
import { WorkflowNotFoundError } from './errors';

vi.mock('@cyoda/http-api-react', () => ({
  axios: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

const { axios } = await import('@cyoda/http-api-react');

/** Every export is read with its numbers as cyoda-go wrote them. */
const keepingNumbers = expect.objectContaining({ transformResponse: expect.any(Function) });

describe('CloudWorkflowGateway', () => {
  let gateway: CloudWorkflowGateway;

  beforeEach(() => {
    vi.clearAllMocks();
    gateway = new CloudWorkflowGateway();
  });

  it('can be instantiated', () => {
    expect(gateway).toBeInstanceOf(CloudWorkflowGateway);
  });

  describe('listWorkflows', () => {
    it('GETs the export endpoint and projects workflows[] to summaries', async () => {
      const exportResponse = {
        entityName: 'Customer',
        modelVersion: 1,
        workflows: [
          {
            version: '1.0',
            name: 'Premium',
            desc: 'Premium customers',
            initialState: 'draft',
            active: true,
            criterion: { type: 'simple', jsonPath: '$.t', operation: 'EQUALS', value: 'premium' },
            states: { draft: { transitions: [] } },
          },
          {
            version: '1.0',
            name: 'Standard',
            initialState: 'pending',
            active: false,
            states: { pending: { transitions: [] } },
          },
        ],
      };
      (axios.get as any).mockResolvedValueOnce({ data: exportResponse });

      const result = await gateway.listWorkflows({ entityName: 'Customer', modelVersion: 1 });

      expect(axios.get).toHaveBeenCalledWith('/model/Customer/1/workflow/export', keepingNumbers);
      expect(result).toEqual([
        {
          name: 'Premium',
          desc: 'Premium customers',
          active: true,
          initialState: 'draft',
          criterion: { type: 'simple', jsonPath: '$.t', operation: 'EQUALS', value: 'premium' },
        },
        {
          name: 'Standard',
          desc: undefined,
          active: false,
          initialState: 'pending',
          criterion: undefined,
        },
      ]);
    });

    it('URL-encodes entityName segments', async () => {
      (axios.get as any).mockResolvedValueOnce({
        data: { entityName: 'Some/Class', modelVersion: 2, workflows: [] },
      });

      await gateway.listWorkflows({ entityName: 'Some/Class', modelVersion: 2 });

      expect(axios.get).toHaveBeenCalledWith('/model/Some%2FClass/2/workflow/export', keepingNumbers);
    });

    it('throws if modelRef is null', async () => {
      await expect(gateway.listWorkflows(null)).rejects.toThrow(
        /modelRef is required/i
      );
    });
  });

  describe('loadWorkflow', () => {
    const exportResponse = {
      entityName: 'Customer',
      modelVersion: 1,
      workflows: [
        { version: '1.0', name: 'Premium', initialState: 'draft', states: {} },
        { version: '1.0', name: 'Standard', initialState: 'pending', states: {} },
      ],
    };

    it('GETs the export endpoint and returns the matching workflow', async () => {
      (axios.get as any).mockResolvedValueOnce({ data: exportResponse });

      const result = await gateway.loadWorkflow(
        { entityName: 'Customer', modelVersion: 1 },
        'Standard'
      );

      expect(axios.get).toHaveBeenCalledWith('/model/Customer/1/workflow/export', keepingNumbers);
      expect(result).toEqual({
        version: '1.0',
        name: 'Standard',
        initialState: 'pending',
        states: {},
      });
    });

    it('throws if no workflow with that name exists in the model', async () => {
      (axios.get as any).mockResolvedValueOnce({ data: exportResponse });

      await expect(
        gateway.loadWorkflow({ entityName: 'Customer', modelVersion: 1 }, 'NoSuchOne')
      ).rejects.toThrow(/NoSuchOne/);
    });

    it('throws if modelRef is null', async () => {
      await expect(gateway.loadWorkflow(null, 'X')).rejects.toThrow(
        /modelRef is required/i
      );
    });
  });
});

describe('CloudWorkflowGateway loadWorkflow — typed not-found error', () => {
  it('throws WorkflowNotFoundError when the named workflow is missing', async () => {
    (axios.get as any).mockResolvedValueOnce({
      data: { entityName: 'Customer', modelVersion: 1, workflows: [] },
    });
    const gw = new CloudWorkflowGateway();
    await expect(
      gw.loadWorkflow({ entityName: 'Customer', modelVersion: 1 }, 'missing'),
    ).rejects.toBeInstanceOf(WorkflowNotFoundError);
  });

  it('names the workflow and the model in its message, which the page shows', async () => {
    (axios.get as any).mockResolvedValueOnce({
      data: { entityName: 'Customer', modelVersion: 1, workflows: [] },
    });
    const gw = new CloudWorkflowGateway();
    await expect(
      gw.loadWorkflow({ entityName: 'Customer', modelVersion: 1 }, 'missing'),
    ).rejects.toThrow(/Workflow "missing" not found in model Customer v1/);
  });
});

describe('CloudWorkflowGateway: what cyoda-go exported goes back as it is stored', () => {
  const model = { entityName: 'Customer', modelVersion: 1 };
  // As cyoda-go exports it: numbers as they were written, workflows in stored order.
  const exportText = '{"entityName":"Customer","modelVersion":1,"workflows":['
    + '{"version":"1.5","name":"a","initialState":"s","active":true,"criterion":{"type":"simple","jsonPath":"$.n","operatorType":"EQUALS","value":1.0},"states":{"s":{}}},'
    + '{"version":"1.5","name":"b","initialState":"s","active":true,"annotations":{"big":12345678901234567890},"states":{"s":{}}},'
    + '{"version":"1.5","name":"c","initialState":"s","active":false,"states":{"s":{}}}]}';
  const workflowsOf = (text: string) => text.slice(text.indexOf('['), -1);
  /** The text of one workflow in the export. */
  const exported = (name: string) => exportText.match(new RegExp(`\\{"version":"1.5","name":"${name}".*?"states":\\{"s":\\{\\}\\}\\}`))![0];

  let gateway: CloudWorkflowGateway;

  beforeEach(() => {
    vi.clearAllMocks();
    gateway = new CloudWorkflowGateway();
    // Like axios: the answer's text goes through the transformResponse the call passes.
    (axios.get as any).mockImplementation(async (_url: string, config?: { transformResponse?: (t: string) => unknown }) => ({
      data: config?.transformResponse ? config.transformResponse(exportText) : JSON.parse(exportText),
    }));
    (axios.post as any).mockResolvedValue({ data: { success: true } });
  });

  const posted = () => (axios.post as any).mock.calls.map(([, body]: [string, unknown]) => JSON.stringify(body));

  it('sends a loaded workflow back alone, with every field and its numbers as cyoda-go wrote them', async () => {
    for (const name of ['a', 'b']) {
      const doc = await gateway.loadWorkflow(model, name);
      await importWorkflows(model, { importMode: 'MERGE', workflows: [doc], stored: true });
    }
    expect(posted()).toEqual([
      `{"importMode":"MERGE","workflows":[${exported('a')}],"allowCycles":true}`,
      `{"importMode":"MERGE","workflows":[${exported('b')}],"allowCycles":true}`,
    ]);
  });

  it('sends the whole list back unchanged, in its order, and allows the cycles the workflows already have', async () => {
    await importWorkflows(model, { importMode: 'REPLACE', workflows: await readStoredWorkflows(model), stored: true });
    expect(posted()).toEqual([`{"importMode":"REPLACE","workflows":${workflowsOf(exportText)},"allowCycles":true}`]);
  });

  // cyoda-go 0.9.1 exports a processor's attachEntity only when true, and an import without it means true.
  const withProcessors = '{"entityName":"Customer","modelVersion":1,"workflows":['
    + '{"version":"1.5","name":"keep","initialState":"s","active":true,"states":{"s":{}}},'
    + '{"version":"1.5","name":"p","initialState":"s","active":true,'
    + '"states":{"s":{"transitions":[{"name":"t","next":"s","manual":true,"processors":['
    + '{"type":"externalized","name":"off","config":{"calculationNodesTags":"x"}},'
    + '{"type":"externalized","name":"bare"},'
    + '{"type":"externalized","name":"on","config":{"attachEntity":true}}]}]}}}]}';
  const processorsSent = [
    { type: 'externalized', name: 'off', config: { attachEntity: false, calculationNodesTags: 'x' } },
    { type: 'externalized', name: 'bare', config: { attachEntity: false } },
    { type: 'externalized', name: 'on', config: { attachEntity: true } },
  ];
  const exportWithProcessors = () => (axios.get as any).mockImplementation(
    async (_url: string, config: { transformResponse: (t: string) => unknown }) => ({ data: config.transformResponse(withProcessors) }),
  );
  const processorsOf = (body: string, name: string) =>
    JSON.parse(body).workflows.find((w: { name: string }) => w.name === name).states.s.transitions[0].processors;

  it('gives a workflow as cyoda-go exported it', async () => {
    exportWithProcessors();
    const doc = await gateway.loadWorkflow(model, 'p');
    expect(JSON.stringify(doc)).toBe(withProcessors.slice(withProcessors.indexOf('{"version":"1.5","name":"p"'), -2));
  });

  describe('the calls of the checked actions', () => {
    const quietly = expect.objectContaining({ muteErrors: true });

    it('reads the stored workflows with their numbers, and leaves showing an error to the caller', async () => {
      const stored = await readStoredWorkflows(model);
      expect(JSON.stringify(stored)).toBe(workflowsOf(exportText));
      expect(axios.get).toHaveBeenCalledWith('/model/Customer/1/workflow/export', quietly);
    });

    it('reads no workflows from a model that never had one', async () => {
      const problem = { status: 404, data: { properties: { errorCode: 'WORKFLOW_NOT_FOUND' } } };
      vi.mocked(axios.get).mockRejectedValueOnce(Object.assign(new Error('404'), { response: problem }));
      expect(await readStoredWorkflows(model)).toEqual([]);
    });

    it('does not read an answer without a list of workflows as no workflows', async () => {
      vi.mocked(axios.get).mockResolvedValueOnce({ data: { entityName: 'Customer', modelVersion: 1 } });
      await expect(readStoredWorkflows(model)).rejects.toThrow(
        'cyoda-go answered the export of Customer.1 in a form the dashboard cannot read: it holds no list of workflows.',
      );
    });

    it('passes on any other failure to read', async () => {
      const problem = { status: 404, data: { properties: { errorCode: 'MODEL_NOT_FOUND' } } };
      vi.mocked(axios.get).mockRejectedValueOnce(Object.assign(new Error('Request failed'), { response: problem }));
      await expect(readStoredWorkflows(model)).rejects.toThrow('Request failed');
    });

    it('sends stored workflows back with attachEntity put back and their cycles allowed', async () => {
      const [, p] = JSON.parse(workflowsOf(withProcessors));
      await importWorkflows(model, { importMode: 'REPLACE', workflows: [p], stored: true });
      expect(axios.post).toHaveBeenCalledWith('/model/Customer/1/workflow/import', expect.anything(), quietly);
      const body = JSON.parse(posted()[0]);
      expect(body.importMode).toBe('REPLACE');
      expect(body.allowCycles).toBe(true);
      expect(processorsOf(posted()[0], 'p')).toEqual(processorsSent);
      // The workflow that was read is not changed by sending it.
      expect(JSON.stringify(p)).not.toContain('"attachEntity":false');
    });

    it('sends an imported file as it is, with cycles allowed: the person has confirmed those of the file', async () => {
      const [, p] = JSON.parse(workflowsOf(withProcessors));
      await importWorkflows(model, { importMode: 'MERGE', workflows: [p], stored: false });
      expect(posted()).toEqual([JSON.stringify({ importMode: 'MERGE', workflows: [p], allowCycles: true })]);
    });
  });
});
