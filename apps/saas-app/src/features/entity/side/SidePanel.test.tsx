import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { parseExact } from '../../../api/exactJson';
import type { Json } from '../lib/json';
import { parseSimpleView } from '../lib/model';
import { visibleRows } from '../lib/rows';
import type { Version } from '../lib/versions';

type Loader = ReturnType<typeof import('../useEntity').useVersionData>;
// The page loads the versions once, for the panel and the timeline; the panel only reads them.
const loader = {
  loaded: new Map<string, Json>(),
  failed: new Set<string>(),
  loading: false,
  older: 0,
  tooLarge: undefined as number | undefined,
  loadOlder: vi.fn(),
  agree: vi.fn(),
  retry: vi.fn(),
};
import { SidePanel } from './SidePanel';

const parse = (text: string) => parseExact(text) as Json;

// 13 strings and a null are set; the model adds x, y and the object o with two fields.
const FIELDS = Array.from({ length: 13 }, (_, i) => `"k${i}":"v"`).join(',');
const WHOLE = `{${FIELDS},"nul":null}`;
const MODEL = parseSimpleView({
  model: {
    $: { '.x': 'STRING', '.y': 'STRING', '#.o': 'OBJECT', '.nul': 'NULL', '.k0': 'STRING' },
    '$.o': { '.q': 'STRING', '.r': 'STRING' },
  },
  uniqueKeys: [{ id: 'by-k0', fields: ['$.k0'] }],
});
const LEGS = `{"legs":[${Array.from({ length: 12 }, (_, i) => `{"m":"m${i}"}`).join(',')}]}`;
const LEGS_MODEL = parseSimpleView({
  model: { $: { '#.legs': 'OBJECT' }, '$.legs[*]': { '#': 'ARRAY_ELEMENT', '.m': 'STRING' } },
});

const version = (n: number, tx: string, more: Partial<Version> = {}): Version => ({
  number: n, transactionId: tx, time: `2026-12-0${n}T10:00:00Z`, person: `p${n}`, kind: n === 1 ? 'created' : 'saved',
  transitions: [], ...more,
});
const VERSIONS = [version(1, 'a'), version(2, 'b', { transitions: ['SEND'] }), version(3, 'c')];

function rowOf(data: Json, id: string, model = MODEL) {
  return visibleRows({ data, model, root: [], open: new Set(), openAll: true, showUnset: true }).find((r) => r.id === id)!;
}

interface Opts {
  data?: string;
  model?: typeof MODEL;
  id?: string;
  versions?: Version[];
}
const onSelect = vi.fn();
const onOpenVersion = vi.fn();
const onCopy = vi.fn();
function setup({ data = WHOLE, model = MODEL, id, versions = VERSIONS }: Opts = {}) {
  const json = parse(data);
  return render(
    <SidePanel
      row={id === undefined ? undefined : rowOf(json, id, model)}
      data={json}
      model={model}
      versions={versions}
      history={loader as Loader}
      onSelect={onSelect}
      onOpenVersion={onOpenVersion}
      onCopy={onCopy}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  loader.loaded = new Map();
  loader.failed = new Set();
  loader.loading = false;
  loader.older = 0;
  loader.tooLarge = undefined;
});

describe('SidePanel without a field', () => {
  it('counts the values set and the fields the model adds, an unset object once', () => {
    setup();
    expect(screen.getByText('14 values set. The model has 3 more fields that are not set here.')).toBeInTheDocument();
  });

  it('uses the singular, and leaves out the model sentence without a model', () => {
    const { rerender } = setup({ data: '{"a":1}', model: parseSimpleView({ model: { $: { '.a': 'INTEGER', '.b': 'STRING' } } }) });
    expect(screen.getByText('1 value set. The model has 1 more field that is not set here.')).toBeInTheDocument();
    rerender(
      <SidePanel data={parse('{"a":1}')} versions={VERSIONS} history={loader as Loader} onSelect={onSelect} onOpenVersion={onOpenVersion} onCopy={onCopy} />,
    );
    expect(screen.getByText('1 value set.')).toBeInTheDocument();
  });

  it('lists the unique keys and the shortcuts', () => {
    setup();
    expect(screen.getByText('by-k0')).toBeInTheDocument();
    for (const key of ['/', '[ ]', '↑ ↓', '→ ←', 'Esc']) expect(screen.getByText(key)).toBeInTheDocument();
    expect(screen.queryByText('Space')).toBeNull();
  });
});

describe('SidePanel with a field', () => {
  it('shows the path, the whole value, the types and the unique key', () => {
    setup({ id: '$.k0' });
    expect(screen.getByText('$.k0')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Value of $.k0' })).toHaveTextContent('v');
    expect(screen.getByText('STRING')).toBeInTheDocument();
    expect(screen.getByText(/Part of the unique key/)).toHaveTextContent('Part of the unique key by-k0.');
  });

  it('says what the model has seen when a field only has null', () => {
    setup({ id: '$.nul' });
    expect(screen.getByText('The model has only seen null here.')).toBeInTheDocument();
  });

  it('says when the field is not in the model', () => {
    setup({ id: '$.k5' });
    expect(screen.getByText('not in the model')).toBeInTheDocument();
  });

  it('copies the value and the path', async () => {
    setup({ id: '$.k0' });
    await userEvent.click(screen.getByRole('button', { name: 'Copy value' }));
    expect(onCopy).toHaveBeenLastCalledWith('v');
    await userEvent.click(screen.getByRole('button', { name: 'Copy path' }));
    expect(onCopy).toHaveBeenLastCalledWith('$.k0');
  });

  it('copies the id of a field under each element as its path', async () => {
    setup({ data: '{"legs":[]}', model: LEGS_MODEL, id: '$.legs[*].m' });
    await userEvent.click(screen.getByRole('button', { name: 'Copy path' }));
    expect(onCopy).toHaveBeenLastCalledWith('$.legs[*].m');
    expect(screen.queryByRole('heading', { name: /History/ })).toBeNull();
  });

  it('goes back to the whole entity', async () => {
    setup({ id: '$.k0' });
    await userEvent.click(screen.getByRole('button', { name: 'Whole entity' }));
    expect(onSelect).toHaveBeenCalledWith(undefined);
  });

  it('shows a value of 10,000 characters whole, in a box that scrolls', () => {
    const long = `${'0123456789'.repeat(1000)}`;
    setup({ data: `{"s":"${long}"}`, model: parseSimpleView({ model: { $: { '.s': 'STRING' } } }), id: '$.s' });
    const box = screen.getByRole('region', { name: 'Value of $.s' });
    expect(box.textContent).toBe(long);
    expect(box).toHaveAttribute('tabindex', '0');
    expect(box.style.overflow).toBe('auto');
    expect(box.style.maxHeight).toBeTruthy();
  });

  it('keeps every digit of a number', () => {
    setup({ data: '{"n":12345678901234567890.50}', model: parseSimpleView({ model: { $: { '.n': 'BIG_DECIMAL' } } }), id: '$.n' });
    expect(screen.getByRole('region', { name: 'Value of $.n' })).toHaveTextContent('12345678901234567890.50');
  });

  it('offers no path for a removed row', () => {
    const removed = { ...rowOf(parse(WHOLE), '$.k0'), change: 'removed' as const, id: '$.legs[-2]' };
    render(
      <SidePanel row={removed} data={parse(WHOLE)} versions={VERSIONS} history={loader as Loader} onSelect={onSelect} onOpenVersion={onOpenVersion} onCopy={onCopy} />,
    );
    expect(screen.queryByRole('button', { name: 'Copy path' })).toBeNull();
    expect(screen.queryByText('$.legs[-2]')).toBeNull();
  });

  it('names the version a removed row is only in', () => {
    const removed = { ...rowOf(parse(WHOLE), '$.k0'), change: 'removed' as const, id: '$.legs[-2]' };
    render(
      <SidePanel
        row={removed}
        data={parse(WHOLE)}
        versions={VERSIONS}
        history={loader as Loader}
        otherVersion="version 4"
        onSelect={onSelect}
        onOpenVersion={onOpenVersion}
        onCopy={onCopy}
      />,
    );
    expect(screen.getByText('This field is only in version 4.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Value of k0 in version 4' })).toHaveTextContent('v');
    expect(screen.queryByRole('button', { name: 'Copy value' })).toBeNull();
  });
});

describe('SidePanel field in a list', () => {
  it('shows the first five elements, then all of them on request, each selectable', async () => {
    setup({ data: LEGS, model: LEGS_MODEL, id: '$.legs[3].m' });
    const list = screen.getByRole('list', { name: 'The same field in every element' });
    expect(within(list).getAllByRole('button')).toHaveLength(5);
    await userEvent.click(within(list).getByRole('button', { name: /m1/ }));
    expect(onSelect).toHaveBeenCalledWith('$.legs[1].m');
    await userEvent.click(screen.getByRole('button', { name: 'Show all 12' }));
    expect(within(list).getAllByRole('button')).toHaveLength(12);
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('keeps the selected element in the list when it is past the fifth', () => {
    setup({ data: LEGS, model: LEGS_MODEL, id: '$.legs[9].m' });
    const list = screen.getByRole('list', { name: 'The same field in every element' });
    expect(within(list).getAllByRole('button')).toHaveLength(6);
    expect(within(list).getByRole('button', { name: /m9/ })).toHaveAttribute('aria-current', 'true');
  });

  it('says that the history follows the position', () => {
    setup({ data: LEGS, model: LEGS_MODEL, id: '$.legs[0].m' });
    expect(
      screen.getByText('This follows the position, not the element: if one was inserted before it, position 0 was another element.'),
    ).toBeInTheDocument();
  });
});

describe('Field history', () => {
  const data = (n: number) => parse(`{"n":${n}}`);
  const N = parseSimpleView({ model: { $: { '.n': 'INTEGER' } } });

  it('lists the versions that changed the field, newest first, with value, time, person and transition', async () => {
    loader.loaded = new Map<string, Json>([['a', data(1)], ['b', data(2)], ['c', data(2)]]);
    setup({ data: '{"n":2}', model: N, id: '$.n' });
    const entries = within(screen.getByRole('list', { name: 'Versions that changed the field' })).getAllByRole('button');
    expect(entries).toHaveLength(2);
    expect(entries[0]).toHaveTextContent('2');
    expect(entries[0]).toHaveTextContent('p2');
    expect(entries[0]).toHaveTextContent('SEND');
    expect(entries[1]).toHaveTextContent('1');
    expect(entries[1]).toHaveTextContent('p1');
    expect(entries[1]).toHaveTextContent('Created');
    expect(within(entries[0]).getByText(/2026/).closest('[title]')).toHaveAttribute('title', expect.stringContaining('2026-12-02'));
    await userEvent.click(entries[0]);
    expect(onOpenVersion).toHaveBeenCalledWith('b');
  });

  it('shows a long value on one line and whole in the title', () => {
    const long = 'x'.repeat(500);
    loader.loaded = new Map<string, Json>([['a', parse(`{"s":"${long}"}`)]]);
    setup({ data: `{"s":"${long}"}`, model: parseSimpleView({ model: { $: { '.s': 'STRING' } } }), id: '$.s', versions: [VERSIONS[0]] });
    expect(screen.getByTitle(`"${long}"`)).toBeInTheDocument();
  });

  it('offers the older versions', async () => {
    loader.older = 69;
    setup({ data: '{"n":2}', model: N, id: '$.n' });
    await userEvent.click(screen.getByRole('button', { name: 'Load the 69 older versions' }));
    expect(loader.loadOlder).toHaveBeenCalled();
  });

  it('asks before loading the versions of a large entity', async () => {
    loader.tooLarge = 1_400_000;
    setup({ data: '{"n":2}', model: N, id: '$.n' });
    expect(screen.getByText('Each version is about 1.4 MB. Load 50 of them?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Load' }));
    expect(loader.agree).toHaveBeenCalled();
  });

  it('says which version could not be loaded and tries again', async () => {
    loader.failed = new Set(['b']);
    loader.loaded = new Map<string, Json>([['a', data(1)]]);
    setup({ data: '{"n":2}', model: N, id: '$.n' });
    expect(screen.getByText(/Version 2 could not be loaded/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(loader.retry).toHaveBeenCalled();
  });

  it('says Loading… while versions come in', () => {
    loader.loading = true;
    setup({ data: '{"n":2}', model: N, id: '$.n' });
    expect(screen.getByText('Loading…')).toBeInTheDocument();
  });
});

describe('Hiding the panel', () => {
  it('hides and shows it, and the focus stays on the button', async () => {
    setup();
    const hide = screen.getByRole('button', { name: 'Hide the side panel' });
    expect(hide).toHaveAttribute('aria-expanded', 'true');
    const target = hide.getAttribute('aria-controls')!;
    expect(document.getElementById(target)).toBeVisible();
    hide.focus();
    fireEvent.click(hide);
    const show = screen.getByRole('button', { name: 'Show the side panel' });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    expect(show).toHaveFocus();
    expect(screen.queryByText(/values set/)).toBeNull();
    fireEvent.click(show);
    expect(screen.getByRole('button', { name: 'Hide the side panel' })).toHaveFocus();
    expect(screen.getByText(/values set/)).toBeInTheDocument();
  });
});
