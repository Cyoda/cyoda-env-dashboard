import { useEffect, useMemo, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { parseExact } from '../../../api/exactJson';
import { useDraft } from '../edit/useDraft';
import { formatJson, type Json } from '../lib/json';
import { parseSimpleView, type Model } from '../../../api/schema/model';
import { visibleRows } from '../lib/rows';
import { fakeLayout } from './testLayout';
import { Tree } from './Tree';
import { Unstyled } from '../../../components/__tests__/unstyled';

fakeLayout();

const parse = (text: string) => parseExact(text) as Json;

const MODEL = parseSimpleView({
  model: {
    $: {
      '.n': 'INTEGER', '.s': 'STRING', '.p': '[INTEGER, STRING]', '.b': 'BOOLEAN', '.v': 'INTEGER', '#.v': 'OBJECT',
      '#.o': 'OBJECT', '#.legs': 'OBJECT', '.z': 'INTEGER',
    },
    '$.v': { '.w': 'STRING' },
    '$.o': { '.q': 'INTEGER' },
    '$.legs[*]': { '#': 'ARRAY_ELEMENT', '.m': 'STRING' },
  },
});

/** The tree while editing, with the state a page keeps, and the draft as JSON below it. */
function Harness({ data, model = MODEL, showUnset = false, open: initiallyOpen = [] }: { data: string; model?: Model; showUnset?: boolean; open?: string[] }) {
  const loaded = useMemo(() => parse(data), [data]);
  const draft = useDraft(loaded, model);
  const { start } = draft;
  useEffect(() => start(), [start]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set(initiallyOpen));
  const [selected, setSelected] = useState<string>();
  const rows = useMemo(
    () => visibleRows({ data: draft.data, model, root: [], open, showUnset, diff: draft.diff }),
    [draft.data, draft.diff, model, open, showUnset],
  );
  return (
    <>
      <Tree
        rows={rows}
        typed
        selected={selected}
        onSelect={setSelected}
        onDeselect={() => setSelected(undefined)}
        onToggle={(id) => setOpen((now) => new Set(now.has(id) ? [...now].filter((x) => x !== id) : [...now, id]))}
        onCopy={() => {}}
        onOpenAlone={() => {}}
        editor={draft.editing ? draft.tree : undefined}
      />
      <output data-testid="draft">{formatJson(draft.data)}</output>
      <output data-testid="changes">{draft.changes.length}</output>
      <button type="button">after</button>
    </>
  );
}

const item = (id: string) => screen.getAllByRole('treeitem').find((el) => el.dataset.id === id)!;
const box = (id: string) => screen.getByRole('textbox', { name: `Value of ${id}` });
const draft = () => screen.getByTestId('draft').textContent;
const changes = () => Number(screen.getByTestId('changes').textContent);

const ODD = parseSimpleView({
  model: { $: { '.a': 'INTEGER', '.nul': 'NULL', '#.obj': 'OBJECT', '.z': 'INTEGER' }, '$.obj': { '.q': 'INTEGER' } },
});

describe('Tree while editing', () => {
  it('gives no input to a field the model has only seen null in, or an object where there is a value; Tab passes them', async () => {
    const user = userEvent.setup();
    // obj holds a value, though the model has only seen an object there.
    render(<Harness data='{"a":1,"obj":5,"z":2}' model={ODD} showUnset />, { wrapper: Unstyled });
    await user.click(await screen.findByRole('textbox', { name: 'Value of $.a' }));
    expect(within(item('$.nul')).getByTestId('value').textContent).toBe('not set');
    expect(within(item('$.nul')).queryByRole('textbox')).toBeNull();
    expect(within(item('$.obj')).queryByRole('textbox')).toBeNull();
    expect(within(item('$.obj')).queryByRole('combobox')).toBeNull();
    expect(within(item('$.obj')).getByTestId('value').textContent).toBe('5');
    await user.tab();
    expect(box('$.z')).toHaveFocus();
    await user.tab({ shift: true });
    expect(box('$.a')).toHaveFocus();
  });

  it('gives a field with one type an input, and one with several a choice of the type to save', async () => {
    render(<Harness data='{"b":true,"n":5,"p":7,"v":1}' />, { wrapper: Unstyled });
    expect(await screen.findByRole('textbox', { name: 'Value of $.n' })).toHaveValue('5');
    expect(screen.queryByRole('combobox', { name: 'Type to save $.n as' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Type to save $.p as' })).toBeInTheDocument();
    expect(within(item('$.p')).getByText('INTEGER')).toBeInTheDocument();
    // BOOLEAN is a choice of true or false.
    expect(screen.getByRole('combobox', { name: 'Value of $.b' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Value of $.b' })).toBeNull();
  });

  it('starts an object empty when OBJECT is chosen', async () => {
    render(<Harness data='{"v":1}' />, { wrapper: Unstyled });
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Type to save $.v as' }));
    fireEvent.click(document.querySelector('.ant-select-item-option[title="OBJECT"]')!);
    await waitFor(() => expect(draft()).toBe('{\n  "v": {}\n}'));
    expect(screen.queryByRole('textbox', { name: 'Value of $.v' })).toBeNull();
    expect(within(item('$.v')).getByTestId('value').textContent).toBe('{}');
  });

  it('keeps "abc" in an INTEGER field with its reason, out of the data', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"n":5}' />, { wrapper: Unstyled });
    const input = await screen.findByRole('textbox', { name: 'Value of $.n' });
    await user.clear(input);
    await user.type(input, 'abc');
    const reason = 'INTEGER takes whole numbers from -2147483648 to 2147483647.';
    expect(input).toHaveValue('abc');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(reason);
    expect(within(item('$.n')).getByText(reason)).toBeInTheDocument();
    expect(draft()).toContain('"n": 5');
  });

  it('makes an emptied number a problem and an emptied string ""', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"n":5,"s":"x"}' />, { wrapper: Unstyled });
    await user.clear(await screen.findByRole('textbox', { name: 'Value of $.n' }));
    expect(box('$.n')).toHaveAccessibleDescription('A number is needed here.');
    await user.clear(box('$.s'));
    expect(draft()).toBe('{\n  "n": 5,\n  "s": ""\n}');
  });

  it('offers Set to null on simple values only, and Remove field on no list element', async () => {
    render(<Harness data='{"legs":[{"m":"a"}],"n":5,"o":{"q":1}}' open={['$.legs', '$.legs[0]']} />, { wrapper: Unstyled });
    await screen.findByRole('textbox', { name: 'Value of $.n' });
    const action = (id: string, name: string) => within(item(id)).queryByRole('button', { name, hidden: true });
    expect(action('$.n', 'Set to null')).not.toBeNull();
    expect(action('$.legs[0].m', 'Set to null')).not.toBeNull();
    expect(action('$.o', 'Set to null')).toBeNull();
    expect(action('$.legs', 'Set to null')).toBeNull();
    expect(action('$.legs[0]', 'Set to null')).toBeNull();
    expect(action('$.legs[0]', 'Remove field')).toBeNull();
    expect(action('$.legs', 'Remove field')).not.toBeNull();
    fireEvent.click(action('$.n', 'Set to null')!);
    expect(draft()).toContain('"n": null');
    expect(box('$.n')).toHaveAttribute('placeholder', 'null');
    fireEvent.click(action('$.o', 'Remove field')!);
    expect(draft()).not.toContain('"o"');
  });

  it('sets a field that was not set', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"n":5,"o":{}}' showUnset open={['$.o']} />, { wrapper: Unstyled });
    const unset = await screen.findByRole('textbox', { name: 'Value of $.o.q' });
    expect(unset).toHaveAttribute('placeholder', 'not set');
    await user.type(unset, '12');
    expect(draft()).toContain('"q": 12');
    expect(item('$.o.q')).toHaveTextContent('was not set');
  });

  it('shows the old value and Undo on a changed row; undoing all leaves no changes', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"n":5,"s":"x"}' />, { wrapper: Unstyled });
    await user.clear(await screen.findByRole('textbox', { name: 'Value of $.n' }));
    await user.type(box('$.n'), '6');
    await user.type(box('$.s'), 'y');
    expect(item('$.n')).toHaveTextContent('was 5');
    expect(item('$.s')).toHaveTextContent('was "x"');
    expect(changes()).toBe(2);
    await user.click(within(item('$.n')).getByRole('button', { name: 'Undo' }));
    await user.click(within(item('$.s')).getByRole('button', { name: 'Undo' }));
    expect(changes()).toBe(0);
    expect(box('$.n')).toHaveValue('5');
    expect(box('$.s')).toHaveValue('x');
    expect(screen.getByRole('tree')).not.toHaveTextContent(/\bwas\b/);
    expect(within(item('$.n')).queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('undoes an invalid value', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"n":5}' />, { wrapper: Unstyled });
    await user.type(await screen.findByRole('textbox', { name: 'Value of $.n' }), 'x');
    expect(box('$.n')).toHaveAttribute('aria-invalid', 'true');
    await user.click(within(item('$.n')).getByRole('button', { name: 'Undo' }));
    expect(box('$.n')).toHaveValue('5');
    expect(box('$.n')).not.toHaveAttribute('aria-invalid');
  });

  it('keeps the focus in the input through every edit', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"n":5}' />, { wrapper: Unstyled });
    const input = await screen.findByRole('textbox', { name: 'Value of $.n' });
    await user.click(input);
    for (const key of ['{Backspace}', '7', 'x', '{Backspace}', '{Backspace}', '{Backspace}']) {
      await user.keyboard(key);
      expect(box('$.n')).toBe(input);
      expect(input).toHaveFocus();
    }
    await user.keyboard('9');
    await user.click(within(item('$.n')).getByRole('button', { name: 'Undo' }));
    expect(box('$.n')).toBe(input);
    expect(input).toHaveFocus();
  });

  it('moves with Tab to the next input in tree order, also to one not drawn yet', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 200 }, (_, i) => `"t${String(i).padStart(3, '0')}":${i}`).join(',');
    render(<Harness data={`{"n":5,"p":7,"s":"x",${many},"z":1}`} />, { wrapper: Unstyled });
    await user.click(await screen.findByRole('textbox', { name: 'Value of $.n' }));
    await user.tab();
    expect(screen.getByRole('combobox', { name: 'Type to save $.p as' })).toHaveFocus();
    await user.tab();
    expect(box('$.p')).toHaveFocus();
    await user.tab();
    expect(box('$.s')).toHaveFocus();
    // The fields the model does not know have no input; $.z is far below and not drawn yet.
    expect(screen.queryByRole('textbox', { name: 'Value of $.z' })).toBeNull();
    await user.tab();
    await waitFor(() => expect(box('$.z')).toHaveFocus());
    await user.tab({ shift: true });
    await waitFor(() => expect(box('$.s')).toHaveFocus());
  });

  it('keeps the row selected when its input is clicked again', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"s":"x"}' />, { wrapper: Unstyled });
    await user.click(await screen.findByRole('textbox', { name: 'Value of $.s' }));
    expect(item('$.s')).toHaveAttribute('aria-selected', 'true');
    await user.click(box('$.s'));
    expect(item('$.s')).toHaveAttribute('aria-selected', 'true');
    expect(box('$.s')).toHaveFocus();
  });

  it('leaves the tree with Tab after the last input', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"n":5}' />, { wrapper: Unstyled });
    await user.click(await screen.findByRole('textbox', { name: 'Value of $.n' }));
    await user.tab();
    expect(screen.getByRole('button', { name: 'after' })).toHaveFocus();
  });
});
