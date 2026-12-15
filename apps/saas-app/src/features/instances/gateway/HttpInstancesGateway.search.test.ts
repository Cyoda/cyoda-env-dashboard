import { afterEach, describe, expect, it, vi } from 'vitest';
import { message } from 'antd';
import { AxiosError, AxiosHeaders, type AxiosAdapter } from 'axios';
import { axios } from '../../../api';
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

  it('keeps the message of an error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}); // the instance logs every error
    // The real one starts React work that can run after the test environment is gone.
    vi.spyOn(message, 'error').mockImplementation(() => ({}) as ReturnType<typeof message.error>);
    answer(400, 'application/problem+json', '{"detail":"INVALID_CONDITION: no"}');
    await expect(search()).rejects.toMatchObject({ response: { data: { detail: 'INVALID_CONDITION: no' } } });
  });
});
