import { afterEach, describe, expect, it, vi } from 'vitest';
import { message } from 'antd';
import { AxiosError, AxiosHeaders, type AxiosAdapter } from 'axios';
import { axios } from '..';
import { HttpInstancesGateway } from './HttpInstancesGateway';

// With the real axios instance, because the fault was in how it reads the body:
// cyoda-go answers a direct search with one entity per line, not with an array.
const ref = { entityName: 'Customer', modelVersion: 1 };
const entity = (id: string) => JSON.stringify({ type: 'ENTITY', data: {}, meta: { id, state: 'Open' } });

describe('HttpInstancesGateway.search reads the answer of cyoda-go', () => {
  const original = axios.defaults.adapter;
  const answer = (status: number, contentType: string, body: string) => {
    const adapter: AxiosAdapter = async (config) => {
      const response = {
        status, statusText: '', data: body, config, headers: new AxiosHeaders({ 'content-type': contentType }),
      };
      if (status >= 400) throw new AxiosError('refused', undefined, config, undefined, response);
      return response;
    };
    axios.defaults.adapter = adapter;
  };
  const search = () => new HttpInstancesGateway().search(ref, {});

  afterEach(() => {
    axios.defaults.adapter = original;
    vi.restoreAllMocks();
  });

  it.each([
    ['no entity', '', []],
    ['one entity', `${entity('a')}\n`, ['a']],
    ['several entities', `${entity('a')}\n${entity('b')}\n`, ['a', 'b']],
  ])('%s', async (_, body, ids) => {
    answer(200, 'application/x-ndjson', body);
    expect((await search()).items.map((item) => item.entityId)).toEqual(ids);
  });

  it('an array', async () => {
    answer(200, 'application/json', `[${entity('a')}]`);
    expect((await search()).items.map((item) => item.entityId)).toEqual(['a']);
  });

  // Today's list and search read numbers as JavaScript numbers: 12345678901234567890 became 12345678901234567000.
  const exact = (id: string) => `{"type":"ENTITY","data":{"big":12345678901234567890,"price":532.50},"meta":{"id":"${id}"}}`;
  const exactData = '{"big":12345678901234567890,"price":532.50}';

  it.each([
    ['one entity', `${exact('a')}\n`],
    ['several entities', `${exact('a')}\n${exact('b')}\n`],
  ])('a search keeps every digit: %s', async (_, body) => {
    answer(200, 'application/x-ndjson', body);
    const items = (await search()).items;
    expect(items.map((item) => JSON.stringify(item.data))).toEqual(items.map(() => exactData));
  });

  it('the list keeps every digit', async () => {
    answer(200, 'application/json', `[${exact('a')}]`);
    const { items } = await new HttpInstancesGateway().list(ref, { pageSize: 20, pageNumber: 0 });
    expect(JSON.stringify(items[0].data)).toBe(exactData);
  });

  it('the audit keeps every digit of the data of an event', async () => {
    const data = '{"id":12345678901234567890,"price":1.0}';
    answer(200, 'application/json', `{"items":[{"eventType":"X","data":${data}}],"pagination":{"hasNext":false}}`);
    const { items } = await new HttpInstancesGateway().loadAuditEvents('e1');
    expect(JSON.stringify(items[0].data)).toBe(data);
  });

  it('keeps the message of an error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}); // the instance logs every error
    // The real one starts React work that can run after the test environment is gone.
    vi.spyOn(message, 'error').mockImplementation(() => ({}) as ReturnType<typeof message.error>);
    answer(400, 'application/problem+json', '{"detail":"INVALID_CONDITION: no"}');
    await expect(search()).rejects.toMatchObject({ response: { data: { detail: 'INVALID_CONDITION: no' } } });
  });
});
