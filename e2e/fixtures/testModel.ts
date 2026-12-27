import type { APIRequestContext, APIResponse } from '@playwright/test';
import { readFixture } from '../dashboard/providers';
import { test as authTest } from './auth';

export interface ModelRef {
  entityName: string;
  modelVersion: number;
}

/** cyoda-go's change levels, from the strictest. */
export type ChangeLevel = 'ARRAY_LENGTH' | 'ARRAY_ELEMENTS' | 'TYPE' | 'STRUCTURAL';

/** A workflow that cyoda-go accepts, with the given states. */
export const workflow = (name: string, states: Record<string, unknown>) => ({
  version: '1.5',
  name,
  initialState: Object.keys(states)[0],
  active: true,
  states,
});

async function accepted(answer: Promise<APIResponse>): Promise<APIResponse> {
  const response = await answer;
  if (!response.ok()) {
    throw new Error(`cyoda-go answered ${response.status()} to ${response.url()}: ${await response.text()}`);
  }
  return response;
}

/** Puts test data into cyoda-go, past the dashboard, as the client "demo-seed". */
export class Cyoda {
  constructor(private readonly api: APIRequestContext) {}

  /** Not locked: that is for storing entities (lockModel), and a workflow can be imported without. */
  async importModel(model: ModelRef, sample: object | string = { id: 1, name: 'sample' }): Promise<void> {
    const data = typeof sample === 'string' ? sample : JSON.stringify(sample);
    const headers = { 'Content-Type': 'application/json' };
    await accepted(this.api.post(`model/import/JSON/SAMPLE_DATA/${model.entityName}/${model.modelVersion}`, { data, headers }));
  }

  /** What a locked model lets an entity write change in it. Set it before the model is locked. */
  async setChangeLevel(model: ModelRef, level: ChangeLevel): Promise<void> {
    await accepted(this.api.post(`model/${model.entityName}/${model.modelVersion}/changeLevel/${level}`));
  }

  /** The model in one of cyoda-go's formats, as text. */
  async exportModel(model: ModelRef, format: 'SIMPLE_VIEW' | 'JSON_SCHEMA' = 'SIMPLE_VIEW'): Promise<string> {
    return (await accepted(this.api.get(`model/export/${format}/${model.entityName}/${model.modelVersion}`))).text();
  }

  async lockModel(model: ModelRef): Promise<void> {
    await accepted(this.api.put(`model/${model.entityName}/${model.modelVersion}/lock`));
  }

  /** Deletes the model's entities and unlocks it first, as cyoda-go refuses to delete a model that has either. */
  async deleteModel(model: ModelRef): Promise<void> {
    await accepted(this.api.delete(`entity/${model.entityName}/${model.modelVersion}`));
    const unlocked = await this.api.put(`model/${model.entityName}/${model.modelVersion}/unlock`);
    // A model that was never locked answers MODEL_ALREADY_UNLOCKED: that is fine.
    if (!unlocked.ok() && !(await unlocked.text()).includes('MODEL_ALREADY_UNLOCKED')) await accepted(Promise.resolve(unlocked));
    await accepted(this.api.delete(`model/${model.entityName}/${model.modelVersion}`));
  }

  /** `doc` as text keeps numbers such as 1.0, which JSON.stringify would change. */
  async importWorkflow(model: ModelRef, doc: object | string, options: { allowCycles?: boolean } = {}): Promise<void> {
    const text = typeof doc === 'string' ? doc : JSON.stringify(doc);
    const data = `{"importMode":"MERGE","workflows":[${text}]${options.allowCycles ? ',"allowCycles":true' : ''}}`;
    const headers = { 'Content-Type': 'application/json' };
    await accepted(this.api.post(`model/${model.entityName}/${model.modelVersion}/workflow/import`, { data, headers }));
  }

  /** Puts back the workflows of an export of exportWorkflows, in their order. */
  async replaceWorkflows(model: ModelRef, exported: string): Promise<void> {
    const workflows = exported.slice(exported.indexOf('['), exported.lastIndexOf(']') + 1);
    const data = `{"importMode":"REPLACE","allowCycles":true,"workflows":${workflows}}`;
    const headers = { 'Content-Type': 'application/json' };
    await accepted(this.api.post(`model/${model.entityName}/${model.modelVersion}/workflow/import`, { data, headers }));
  }

  /** How many of the model's entities are in each state. */
  async countByState(model: ModelRef): Promise<Record<string, number>> {
    const response = await accepted(this.api.post(`entity/stats/${model.entityName}/${model.modelVersion}/query`, { data: { groupBy: ['state'] } }));
    const buckets: Array<{ groupKey: Array<{ value: string }>; count: number }> = await response.json();
    return Object.fromEntries(buckets.map((b) => [b.groupKey[0].value, b.count]));
  }

  /** The model's workflows as cyoda-go exports them, as text, so that no number changes on the way. */
  async exportWorkflows(model: ModelRef): Promise<string> {
    const response = await accepted(this.api.get(`model/${model.entityName}/${model.modelVersion}/workflow/export`));
    return response.text();
  }

  /** The state machine events of an entity, newest first, page after page. */
  async auditEvents(id: string): Promise<Array<{ eventType: string; transactionId: string }>> {
    const events = [];
    let cursor: string | undefined;
    do {
      const params: Record<string, string> = { eventType: 'StateMachine', limit: '1000', ...(cursor ? { cursor } : {}) };
      const page = await (await accepted(this.api.get(`audit/entity/${id}`, { params }))).json();
      events.push(...page.items);
      cursor = page.pagination?.hasNext ? page.pagination.nextCursor : undefined;
    } while (cursor);
    return events;
  }

  /** `data` as text keeps numbers such as 12345678901234567890, which JSON.stringify would change. */
  async createEntity(model: ModelRef, data: object | string): Promise<string> {
    const body = typeof data === 'string' ? data : JSON.stringify(data);
    const headers = { 'Content-Type': 'application/json' };
    const response = await accepted(this.api.post(`entity/JSON/${model.entityName}/${model.modelVersion}`, { data: body, headers }));
    return (await response.json())[0].entityIds[0];
  }

  /** Many entities in one call, up to a thousand to a transaction; texts keep every digit. Answers their ids. */
  async createEntities(model: ModelRef, data: string[]): Promise<string[]> {
    const headers = { 'Content-Type': 'application/json' };
    const url = `entity/JSON/${model.entityName}/${model.modelVersion}?transactionWindow=1000`;
    const response = await accepted(this.api.post(url, { data: `[${data.join(',')}]`, headers }));
    // A chunk that failed is an element without ids, after those that were kept.
    const chunks: Array<{ entityIds?: string[] }> = await response.json();
    const ids = chunks.flatMap((chunk) => chunk.entityIds ?? []);
    if (ids.length !== data.length) throw new Error(`cyoda-go stored ${ids.length} of ${data.length}: ${JSON.stringify(chunks)}`);
    return ids;
  }

  /** The answer for an entity, as text, so that no number changes on the way. */
  async readEntity(id: string): Promise<string> {
    return (await accepted(this.api.get(`entity/${id}`))).text();
  }

  /** `data` as text keeps every digit, as in createEntity. */
  async updateEntity(id: string, data: object | string): Promise<void> {
    const body = typeof data === 'string' ? data : JSON.stringify(data);
    const headers = { 'Content-Type': 'application/json' };
    await accepted(this.api.put(`entity/JSON/${id}`, { data: body, headers }));
  }

  /** Saves `data` with a manual transition. */
  async fireTransition(id: string, transition: string, data: object): Promise<void> {
    await accepted(this.api.put(`entity/JSON/${id}/${transition}`, { data }));
  }

  async deleteEntity(id: string): Promise<void> {
    await accepted(this.api.delete(`entity/${id}`));
  }
}

/** The text of one workflow in an export, as cyoda-go wrote it. */
export function workflowText(exported: string, name: string): string {
  const start = exported.indexOf(`{"version":"1.5","name":${JSON.stringify(name)}`);
  if (start < 0) throw new Error(`no workflow ${name} in ${exported}`);
  let depth = 0;
  let inString = false;
  for (let i = start; i < exported.length; i++) {
    const c = exported[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return exported.slice(start, i + 1);
  }
  throw new Error(`unfinished workflow ${name}`);
}

export interface Order {
  id: string;
  /** The address of the list that shows it. */
  list: string;
  data: { orderNumber: string; customer: string; quantity: number; note: string };
}

export const test = authTest.extend<{ cyoda: Cyoda; model: ModelRef; order: Order }>({
  cyoda: async ({ playwright }, use) => {
    const { cyodaUrl, seedClient } = readFixture();
    const client = Buffer.from(`${seedClient.clientId}:${seedClient.clientSecret}`).toString('base64');
    const anonymous = await playwright.request.newContext({ baseURL: cyodaUrl });
    const response = await anonymous.post('/api/tenants/demo/oauth/token', {
      headers: { Authorization: `Basic ${client}` },
      form: { grant_type: 'client_credentials' },
    });
    if (!response.ok()) throw new Error(`cyoda-go gave the client demo-seed no token: ${response.status()}`);
    const { access_token: token } = await response.json();
    await anonymous.dispose();

    const api = await playwright.request.newContext({
      baseURL: `${cyodaUrl}/api/`,
      extraHTTPHeaders: { Authorization: `Bearer ${token}` },
    });
    await use(new Cyoda(api));
    await api.dispose();
  },

  /** A model of the test's own, without a workflow. */
  model: async ({ cyoda }, use, testInfo) => {
    const model = { entityName: `E2E_${testInfo.testId.replace(/[^A-Za-z0-9]/g, '_')}_${Date.now()}`, modelVersion: 1 };
    await cyoda.importModel(model);
    await use(model);
    await cyoda.deleteModel(model);
  },

  /** An entity of the test's own, of the demo's model DemoOrder. */
  order: async ({ cyoda }, use) => {
    const { name, version } = readFixture().model;
    const data = { orderNumber: `E2E-${Date.now()}`, customer: 'Test Ltd', quantity: 1, note: 'From a browser test' };
    const id = await cyoda.createEntity({ entityName: name, modelVersion: version }, data);
    await use({ id, data, list: `/models/${name}/${version}/entities` });
    await cyoda.deleteEntity(id);
  },
});

export { expect } from '@playwright/test';
