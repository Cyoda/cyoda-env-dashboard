import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { AxiosError, AxiosHeaders } from 'axios';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { allowRouterRequests } from '../../components/__tests__/dataRouter';
import { fakeCodeLayout } from '../../components/__tests__/codeLayout';
import { Unstyled } from '../../components/__tests__/unstyled';
import { MODEL, simpleView } from './model.testdata';

const { get, download } = vi.hoisted(() => ({ get: vi.fn(), download: vi.fn() }));
vi.mock('../../api/axios', () => ({ default: { get } }));
vi.mock('../../components/textActions', async (original) => ({
  ...(await original<typeof import('../../components/textActions')>()),
  downloadText: download,
}));

import { Schema } from './Schema';

allowRouterRequests();
fakeCodeLayout();

const JSON_SCHEMA = '{"currentState":"LOCKED","model":{"properties":{"10":{"type":"integer"},"9":{"type":"integer"}},"type":"object"}}';
const ADDRESS = '/models/Order/1/schema';

const failure = (detail: string) =>
  new AxiosError('Request failed', '500', undefined, undefined, {
    status: 500, statusText: '', data: { detail }, headers: {}, config: { headers: new AxiosHeaders() },
  });

/** What cyoda-go answers per format; an error is thrown. It can be changed on the way. */
let answers: Record<'SIMPLE_VIEW' | 'JSON_SCHEMA', string | Error>;
const asked = () => get.mock.calls.map(([url]) => String(url).split('/')[3]);

beforeEach(() => {
  answers = { SIMPLE_VIEW: MODEL, JSON_SCHEMA };
  download.mockReset();
  get.mockReset().mockImplementation(async (url: string) => {
    const answer = answers[url.split('/')[3] as keyof typeof answers];
    if (answer instanceof Error) throw answer;
    return { data: answer };
  });
});

function setup(search = '') {
  const user = userEvent.setup();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: ADDRESS, element: <Schema modelRef={{ entityName: 'Order', modelVersion: 1 }} /> },
      { path: '*', element: <p>elsewhere</p> },
    ],
    { initialEntries: ['/before', `${ADDRESS}${search}`], initialIndex: 1 },
  );
  render(
    <App>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </App>,
    { wrapper: Unstyled },
  );
  return { user, router, client };
}

const table = () => screen.findByRole('table');
/** The paths of the rows drawn. */
const paths = () => screen.queryAllByTestId('path').map((cell) => cell.textContent);
const rowOf = (path: string) => screen.getAllByRole('row').find((r) => within(r).queryByTestId('path')?.textContent === path)!;
const view = (name: string) => within(screen.getByRole('radiogroup', { name: 'View' })).getByRole('radio', { name });
const filterBox = () => screen.getByRole('searchbox', { name: 'Filter fields' });
const twisty = (path: string) => screen.getByRole('button', { name: `Fields of ${path}` });

describe('Schema', () => {
  it('has its heading and names the browser tab', async () => {
    setup();
    expect(screen.getByRole('heading', { level: 1, name: 'Schema' })).toBeInTheDocument();
    expect(document.title).toBe('Order 1 · Schema');
    await table();
  });

  it.each([
    ['', 'Fields'],
    ['?view=fields', 'Fields'],
    ['?view=x', 'Fields'],
    ['?view=simple', 'Simple Schema'],
    ['?view=json', 'JSON Schema'],
  ])('%s shows %s', async (search, name) => {
    setup(search);
    expect(view(name)).toBeChecked();
    if (name === 'Fields') await table();
    else expect(await screen.findByRole('textbox', { name })).toBeInTheDocument();
  });

  it('keeps the view in the address, as a new place in the history, and the other parameters', async () => {
    const { user, router } = setup('?x=1');
    await table();
    await user.click(view('JSON Schema'));
    expect(router.state.location.search).toBe('?x=1&view=json');
    expect(view('JSON Schema')).toHaveFocus();
    expect(await screen.findByRole('textbox', { name: 'JSON Schema' })).toBeInTheDocument();
    await user.click(view('Fields'));
    expect(router.state.location.search).toBe('?x=1');
    await act(async () => router.navigate(-1));
    expect(view('JSON Schema')).toBeChecked();
  });

  it('asks for the JSON Schema only when it shows', async () => {
    const { user } = setup();
    await table();
    await user.click(view('Simple Schema'));
    await screen.findByRole('textbox', { name: 'Simple Schema' });
    expect(new Set(asked())).toEqual(new Set(['SIMPLE_VIEW']));
    await user.click(view('JSON Schema'));
    await screen.findByRole('textbox', { name: 'JSON Schema' });
    expect(asked()).toContain('JSON_SCHEMA');
  });
});

describe('Fields', () => {
  it('lists the fields with their types and unique keys, all open in a small model', async () => {
    setup();
    await table();
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Field', 'Path', 'Types', 'Unique keys', 'Search']);
    expect(paths()).toHaveLength(14);
    expect(paths()).toContain('$.legs[*].m');
    expect(rowOf('$.n')).toHaveTextContent('INTEGER | STRING');
    expect(within(rowOf('$.o.q')).getAllByTitle('Unique key by-n-q: $.n, $.o.q')[0]).toHaveTextContent('by-n-q');
    expect(within(rowOf('$.x')).queryByTitle(/Unique key/)).toBeNull();
    expect(screen.queryByText(/not locked/)).toBeNull();
  });

  it('opens and closes, one or all', async () => {
    const { user } = setup();
    await table();
    expect(twisty('$.legs')).toHaveAttribute('aria-expanded', 'true');
    await user.click(twisty('$.legs'));
    expect(twisty('$.legs')).toHaveAttribute('aria-expanded', 'false');
    expect(paths()).not.toContain('$.legs[*].m');
    expect(paths()).toContain('$.o.q');
    await user.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(paths()).not.toContain('$.o.q');
    expect(paths()).toHaveLength(11);
    await user.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(paths()).toHaveLength(14);
  });

  it('leads from a field to a search by it, with nothing of the field in the address', async () => {
    const { user, router } = setup();
    await table();
    const own = within(rowOf('$.x')).getByRole('link', { name: 'Search by this: $.x' });
    expect(own).toHaveAttribute('href', '/models/Order/1/entities');
    expect(within(rowOf('$.x')).getByRole('link', { name: 'Search by its elements: $.x[*]' })).toBeInTheDocument();
    expect(within(rowOf('$.legs')).queryByRole('link')).toBeNull();
    // Only its elements have simple types.
    await user.click(within(rowOf('$.mix')).getByRole('link', { name: 'Search by this: $.mix[*]' }));
    expect(router.state.location).toMatchObject({
      pathname: '/models/Order/1/entities', search: '', state: { ask: { path: '$.mix[*]', types: ['INTEGER'] } },
    });
  });

  it('filters by name or path, and gives back what was open', async () => {
    const { user } = setup();
    await table();
    await user.click(twisty('$.legs'));
    expect(filterBox()).toHaveAttribute('placeholder', 'Filter by name or path');
    await user.type(filterBox(), 'leg');
    expect(paths()).toEqual(['$.legs', '$.legs[*].m']);
    await user.click(twisty('$.legs'));
    expect(paths()).toEqual(['$.legs']);
    await user.type(filterBox(), 's');
    expect(paths()).toEqual(['$.legs', '$.legs[*].m']);
    await user.clear(filterBox());
    expect(paths()).toHaveLength(13);
    await user.type(filterBox(), 'zz');
    expect(screen.getByText('No field has that in its name or path.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('draws 200 rows of a large model at a time, and only its top level at first', async () => {
    const objects = Object.fromEntries(
      Array.from({ length: 100 }, (_, i) => [`$.o${i}`, Object.fromEntries(Array.from({ length: 20 }, (_, j) => [`.f${j}`, 'STRING']))]),
    );
    answers.SIMPLE_VIEW = simpleView(objects);
    const { user } = setup();
    await table();
    expect(paths()).toHaveLength(100);
    await user.click(filterBox());
    await user.paste('$.o');
    expect(paths()).toHaveLength(200);
    await user.click(screen.getByRole('button', { name: 'Show 200 more of 1,900' }));
    expect(paths()).toHaveLength(400);
    expect(screen.getByRole('button', { name: 'Show 200 more of 1,700' })).toHaveFocus();
    await user.clear(filterBox());
    expect(paths()).toHaveLength(100);
  });

  it('goes on from the first new row when the last rows are shown', async () => {
    answers.SIMPLE_VIEW = simpleView({ $: Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`.f${i}`, 'STRING'])) });
    const { user } = setup();
    await table();
    await user.click(screen.getByRole('button', { name: 'Show 50 more of 50' }));
    const all = paths();
    expect(all).toHaveLength(250);
    expect(rowOf(all[200]!)).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('link', { name: `Search by this: ${all[200]}` })).toHaveFocus();
  });

  it('says that the model is not locked, and when it has no fields', async () => {
    answers.SIMPLE_VIEW = '{"currentState":"UNLOCKED","model":{"$":{}}}';
    setup();
    expect(await screen.findByText('This model is not locked. Its fields may still change.')).toBeInTheDocument();
    expect(screen.getByText('This model has no fields.')).toBeInTheDocument();
  });

  it('says when the answer is no model; Simple Schema still shows it', async () => {
    answers.SIMPLE_VIEW = '{"model":{"x":1}}';
    const { user } = setup();
    expect(await screen.findByText("cyoda-go's answer cannot be read as fields. Simple Schema shows it as it was sent.")).toBeInTheDocument();
    await user.click(view('Simple Schema'));
    expect(await screen.findByRole('textbox', { name: 'Simple Schema' })).toHaveTextContent('"x": 1');
  });

  it('keeps what it shows when reading again fails, and what was open when there is a new field', async () => {
    const { user, client } = setup();
    await table();
    await user.click(twisty('$.o'));
    await user.type(filterBox(), 'o');
    answers.SIMPLE_VIEW = failure('down');
    await act(async () => client.refetchQueries());
    expect(paths()).toContain('$.o');
    expect(filterBox()).toHaveValue('o');
    expect(screen.queryByText('The fields could not be loaded.')).toBeNull();
    answers.SIMPLE_VIEW = MODEL.replace('".q":"INTEGER"', '".q":"INTEGER",".new":"STRING"');
    await act(async () => client.refetchQueries());
    await waitFor(() => expect(paths()).toContain('$.o.new'));
    await user.clear(filterBox());
    expect(paths()).not.toContain('$.o.new');
    expect(paths()).toContain('$.legs[*].m');
  });
});

describe('Simple Schema and JSON Schema', () => {
  const INDENTED = `{
  "currentState": "LOCKED",
  "model": {
    "properties": {
      "10": {
        "type": "integer"
      },
      "9": {
        "type": "integer"
      }
    },
    "type": "object"
  }
}`;

  it('copies and saves the text shown, in the order sent', async () => {
    const { user } = setup('?view=json');
    const text = await screen.findByRole('textbox', { name: 'JSON Schema' });
    expect([...text.querySelectorAll('.cm-line')].map((line) => line.textContent).join('\n')).toBe(INDENTED);
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(await navigator.clipboard.readText()).toBe(INDENTED);
    await user.click(screen.getByRole('button', { name: 'Download' }));
    expect(download).toHaveBeenLastCalledWith('Order.1.schema.json', INDENTED);
    await user.click(view('Simple Schema'));
    await screen.findByRole('textbox', { name: 'Simple Schema' });
    await user.click(screen.getByRole('button', { name: 'Download' }));
    expect(download).toHaveBeenLastCalledWith('Order.1.simple.json', expect.stringContaining('"currentState": "LOCKED"'));
  });

  it('finds text, and goes through what it found', async () => {
    const { user } = setup('?view=json');
    await screen.findByRole('textbox', { name: 'JSON Schema' });
    const box = screen.getByRole('searchbox', { name: 'Find in this schema' });
    await user.type(box, 'type');
    expect(await screen.findByText('3 matches')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next match' }));
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous match' }));
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    await user.type(box, 'zz');
    expect(await screen.findByText('No matches')).toBeInTheDocument();
  });
});

describe('a view that cannot be loaded', () => {
  it.each([
    ['', 'SIMPLE_VIEW', 'The fields could not be loaded.'],
    ['?view=simple', 'SIMPLE_VIEW', 'The Simple Schema could not be loaded.'],
    ['?view=json', 'JSON_SCHEMA', 'The JSON Schema could not be loaded.'],
  ] as const)('%s says so, with the reason, and Try again', async (search, format, text) => {
    const good = answers[format];
    answers[format] = failure('MODEL_NOT_FOUND: cannot find model');
    const { user } = setup(search);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByText('MODEL_NOT_FOUND: cannot find model')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    answers[format] = good;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(text)).toBeNull());
    expect(await screen.findByRole('searchbox')).toBeInTheDocument();
  });

  it.each(['', '?view=json'])('%s shows a spinner while it is trying again', async (search) => {
    answers.SIMPLE_VIEW = answers.JSON_SCHEMA = failure('down');
    const { user } = setup(search);
    const again = await screen.findByRole('button', { name: 'Try again' });
    get.mockImplementation(() => new Promise(() => undefined));
    await user.click(again);
    await waitFor(() => expect(document.querySelector('.ant-spin')).toBeInTheDocument());
  });

  it('leaves the other views working', async () => {
    answers.JSON_SCHEMA = failure('down');
    const { user } = setup('?view=json');
    await screen.findByText('The JSON Schema could not be loaded.');
    await user.click(view('Fields'));
    await table();
    expect(paths()).toHaveLength(14);
  });
});
