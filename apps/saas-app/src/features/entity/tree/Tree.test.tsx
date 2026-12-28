import { useMemo, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { parseExact } from '../../../api/exactJson';
import { compare } from '../lib/compare';
import { FIND_HINT, FIND_ON_HINT } from '../lib/conditions';
import type { Json } from '../lib/json';
import { parseSimpleView, type Model } from '../../../api/schema/model';
import { visibleRows } from '../lib/rows';
import { fakeLayout } from './testLayout';
import { Tree, type TreeProps } from './Tree';
import { Unstyled } from '../../../components/__tests__/unstyled';

const parse = (text: string) => parseExact(text) as Json;

fakeLayout();

interface HarnessProps extends Partial<TreeProps> {
  data: string;
  model?: Model;
  showUnset?: boolean;
  initiallyOpen?: string[];
  other?: string;
}

/** The tree with the state a page keeps: what is open and what is selected. */
function Harness({ data, model, showUnset = false, initiallyOpen = [], other, ...props }: HarnessProps) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set(initiallyOpen));
  const [selected, setSelected] = useState<string>();
  const value = useMemo(() => parse(data), [data]);
  const diff = useMemo(() => (other === undefined ? undefined : compare(parse(other), value)), [other, value]);
  const rows = useMemo(
    () => visibleRows({ data: value, model, root: [], open, showUnset, diff }),
    [value, model, open, showUnset, diff],
  );
  const toggle = (id: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <>
      <Tree
        rows={rows}
        typed={model !== undefined}
        selected={selected}
        onSelect={setSelected}
        onDeselect={() => setSelected(undefined)}
        onToggle={toggle}
        onCopy={() => {}}
        onOpenAlone={() => {}}
        {...props}
      />
      <button type="button">after</button>
    </>
  );
}

const items = () => screen.getAllByRole('treeitem');
const item = (id: string) => items().find((el) => el.dataset.id === id);
const active = () => {
  const tree = screen.getByRole('tree');
  const id = tree.getAttribute('aria-activedescendant');
  return id ? document.getElementById(id)?.dataset.id : undefined;
};

const model = parseSimpleView({
  model: { $: { '.s': 'STRING', '.n': 'INTEGER', '.z': 'STRING', '.u': 'STRING' } },
});

describe('Tree', () => {
  it('shows values as JSON, null, not set and what the model lacks', () => {
    render(<Harness data='{"s":"5","n":5,"z":null,"x":12345678901234567890}' model={model} showUnset />);
    const value = (id: string) => within(item(id)!).getByTestId('value').textContent;
    const types = (id: string) => within(item(id)!).getByTestId('types').textContent;
    expect(value('$.s')).toBe('"5"');
    expect(value('$.n')).toBe('5');
    expect(value('$.z')).toBe('null');
    expect(value('$.u')).toBe('not set');
    expect(value('$.x')).toBe('12345678901234567890');
    expect(types('$.s')).toBe('STRING');
    expect(types('$.x')).toBe('not in the model');
  });

  it('leaves out the types without a model', () => {
    render(<Harness data='{"s":"5"}' />);
    expect(within(item('$.s')!).queryByTestId('types')).toBeNull();
  });

  it('follows the ARIA tree pattern', async () => {
    render(<Harness data='{"a":{"b":1,"c":2},"d":3}' initiallyOpen={['$.a']} />);
    const tree = screen.getByRole('tree');
    expect(tree).toHaveAttribute('aria-label');
    expect(item('$.a')).toHaveAttribute('aria-level', '1');
    expect(item('$.a')).toHaveAttribute('aria-expanded', 'true');
    expect(item('$.a')).toHaveAttribute('aria-posinset', '1');
    expect(item('$.a')).toHaveAttribute('aria-setsize', '2');
    expect(item('$.a.c')).toHaveAttribute('aria-level', '2');
    expect(item('$.a.c')).toHaveAttribute('aria-posinset', '2');
    expect(item('$.a.c')).toHaveAttribute('aria-setsize', '2');
    expect(item('$.a.c')).not.toHaveAttribute('aria-expanded');
    expect(item('$.d')).toHaveAttribute('aria-selected', 'false');
    await userEvent.click(within(item('$.d')!).getByTestId('value'));
    expect(item('$.d')).toHaveAttribute('aria-selected', 'true');
    expect(active()).toBe('$.d');
  });

  it('moves with the keys and is one Tab stop', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"a":{"b":{"c":1}},"d":2}' />);
    await user.tab(); // the width of the name column comes first
    await user.tab();
    expect(screen.getByRole('tree')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(active()).toBe('$.a');
    await user.keyboard('{ArrowDown}');
    expect(active()).toBe('$.d');
    await user.keyboard('{ArrowUp}');
    expect(active()).toBe('$.a');
    await user.keyboard('{End}');
    expect(active()).toBe('$.d');
    await user.keyboard('{Home}');
    expect(active()).toBe('$.a');

    await user.keyboard('{ArrowRight}');
    expect(item('$.a')).toHaveAttribute('aria-expanded', 'true');
    expect(active()).toBe('$.a');
    await user.keyboard('{ArrowRight}');
    expect(active()).toBe('$.a.b');
    await user.keyboard('{ArrowLeft}');
    expect(active()).toBe('$.a');
    expect(item('$.a')).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{ArrowLeft}');
    expect(item('$.a')).toHaveAttribute('aria-expanded', 'false');
    expect(active()).toBe('$.a');

    await user.keyboard('{Enter}');
    expect(item('$.a')).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Enter}');
    expect(item('$.a')).toHaveAttribute('aria-expanded', 'false');

    expect(screen.getByRole('tree')).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'after' })).toHaveFocus();
  });

  it('gives an empty object or list no twisty, and opens it not', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    render(<Harness data='{"e":{},"l":[],"o":{"x":1}}' onToggle={onToggle} />);
    for (const id of ['$.e', '$.l']) {
      expect(item(id)).not.toHaveAttribute('aria-expanded');
      expect(item(id)!.querySelector('.entity-tree__twisty')!.childElementCount).toBe(0);
    }
    expect(item('$.o')).toHaveAttribute('aria-expanded', 'false');
    await user.click(within(item('$.e')!).getByTestId('name'));
    await user.keyboard('{ArrowRight}{Enter}');
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('opens an empty object the model has fields for, while unset fields are shown', () => {
    const withFields = parseSimpleView({ model: { $: { '#.e': 'OBJECT' }, '$.e': { '.q': 'STRING' } } });
    render(<Harness data='{"e":{}}' model={withFields} showUnset />);
    expect(item('$.e')).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the keys on the nearest shown row above a selected row that is no longer shown', async () => {
    const user = userEvent.setup();
    const data = parse('{"a":1,"b":{"y":2},"c":3}');
    const rowsOf = (open: string[]) => visibleRows({ data, root: [], open: new Set(open), showUnset: false });
    const onSelect = vi.fn();
    const props = { typed: false, selected: '$.b.y', onSelect, onToggle: vi.fn(), onCopy: vi.fn(), onOpenAlone: vi.fn() };
    const { rerender } = render(<Tree rows={rowsOf(['$.b'])} {...props} />);
    expect(active()).toBe('$.b.y');
    rerender(<Tree rows={rowsOf([])} {...props} />);
    expect(active()).toBe('$.b');
    expect(item('$.b')).toHaveAttribute('aria-selected', 'false');
    screen.getByRole('tree').focus();
    await user.keyboard('{ArrowDown}');
    expect(onSelect).toHaveBeenLastCalledWith('$.c', 'keyboard');
  });

  it('draws only the visible rows of 2,000, and End shows the last one', async () => {
    const user = userEvent.setup();
    const data = JSON.stringify({ items: Array.from({ length: 2_000 }, (_, i) => i) });
    render(<Harness data={data} initiallyOpen={['$.items']} />);
    expect(items().length).toBeGreaterThan(5);
    expect(items().length).toBeLessThan(100);
    await user.click(within(item('$.items[3]')!).getByTestId('value'));
    await user.keyboard('{End}');
    expect(active()).toBe('$.items[1999]');
    // The rows around it are drawn too: the tree scrolled, not only the active row is kept.
    await waitFor(() => expect(item('$.items[1990]')).toBeDefined());
    expect(item('$.items[1999]')).toBeDefined();
    expect(items().length).toBeLessThan(100);
  });

  it('names the other version of a changed row, never "was"', () => {
    render(
      <Harness
        data='{"amount":241,"tags":["a"],"new":1}'
        other='{"amount":240,"tags":["a","b"],"gone":true}'
        otherVersion="version 5"
        initiallyOpen={['$.tags']}
      />,
    );
    expect(item('$.amount')).toHaveTextContent('version 5: 240');
    expect(item('$.new')).toHaveTextContent('only in this version');
    expect(item('$.new')).not.toHaveTextContent('version 5');
    expect(item('$.gone')).toHaveTextContent('only in version 5');
    expect(item('$.tags[-2]')).toHaveTextContent('only in version 5');
    expect(screen.getByRole('tree')).not.toHaveTextContent(/\bwas\b/);
  });

  it('shows the id as the name tooltip, but not the [-2] id of a removed row', () => {
    render(<Harness data='{"legs":[{"m":"a"}]}' other='{"legs":[{"m":"a"},{"m":"b"}]}' initiallyOpen={['$.legs']} />);
    expect(within(item('$.legs[0]')!).getByTestId('name')).toHaveAttribute('title', '$.legs[0]');
    const removed = items().find((el) => el.dataset.id === '$.legs[-2]')!;
    expect(removed).toBeTruthy();
    expect(within(removed).getByTestId('name')).not.toHaveAttribute('title');
  });

  it('counts the changes inside a closed parent', () => {
    render(<Harness data='{"a":{"b":2,"c":3}}' other='{"a":{"b":1,"c":4}}' otherVersion="version 5" />);
    expect(item('$.a')).toHaveTextContent('2 changes inside');
  });

  it('offers Copy, Path and Open alone on a row', () => {
    const onCopy = vi.fn();
    const onOpenAlone = vi.fn();
    render(<Harness data='{"o":{"a":1},"s":"x"}' onCopy={onCopy} onOpenAlone={onOpenAlone} />);
    fireEvent.click(within(item('$.s')!).getByRole('button', { name: 'Copy', hidden: true }));
    expect(onCopy).toHaveBeenLastCalledWith(expect.objectContaining({ id: '$.s' }), 'value');
    fireEvent.click(within(item('$.s')!).getByRole('button', { name: 'Path', hidden: true }));
    expect(onCopy).toHaveBeenLastCalledWith(expect.objectContaining({ id: '$.s' }), 'path');
    expect(within(item('$.s')!).queryByRole('button', { name: 'Open alone', hidden: true })).toBeNull();
    fireEvent.click(within(item('$.o')!).getByRole('button', { name: 'Open alone', hidden: true }));
    expect(onOpenAlone).toHaveBeenCalledWith(expect.objectContaining({ id: '$.o' }));
  });

  it('ticks a value to find entities by mouse, without selecting the row', () => {
    const onPick = vi.fn();
    const onSelect = vi.fn();
    render(<Harness data='{"o":{"a":1},"s":"x","n":null}' initiallyOpen={['$.o']} picks={new Set(['$.n'])} onPick={onPick} onSelect={onSelect} />);
    const box = (id: string) => within(item(id)!).queryByRole('checkbox', { name: `Use ${id} to find entities`, hidden: true });
    expect(box('$.o')).toBeNull();
    expect(box('$.n')).toBeChecked();
    expect(item('$.n')).toHaveAttribute('aria-checked', 'true');
    expect(item('$.s')).toHaveAttribute('aria-checked', 'false');
    expect(item('$.o')).not.toHaveAttribute('aria-checked');
    // Each box explains itself to the mouse, in the words of the side panel's button.
    expect(box('$.s')!.closest('[title]')).toHaveAttribute('title', FIND_HINT);
    expect(box('$.n')!.closest('[title]')).toHaveAttribute('title', FIND_ON_HINT);
    fireEvent.click(box('$.o.a')!);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: '$.o.a' }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('shows the boxes off with a reason, keeping their column, when ticking is off', async () => {
    const onPick = vi.fn();
    render(<Harness data='{"s":"x","o":{}}' picks={new Set(['$.s'])} pickOff="Finish or cancel the edit first." />);
    expect(document.querySelector('.entity-tree--picking')).not.toBeNull();
    const box = within(item('$.s')!).getByRole('checkbox', { name: 'Use $.s to find entities', hidden: true });
    expect(box).toBeDisabled();
    expect(box).toBeChecked();
    expect(box.closest('[title]')).toHaveAttribute('title', 'Finish or cancel the edit first.');
    expect(item('$.s')).not.toHaveAttribute('aria-checked');
    fireEvent.keyDown(screen.getByRole('tree'), { key: ' ' });
    expect(onPick).not.toHaveBeenCalled();
  });

  it('offers no ticks without onPick', () => {
    render(<Harness data='{"s":"x"}' />);
    expect(screen.queryByRole('checkbox', { hidden: true })).toBeNull();
    expect(item('$.s')).not.toHaveAttribute('aria-checked');
  });

  it('ticks the active row with Space, and Space never scrolls the page', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<Harness data='{"o":{"a":1},"s":"x"}' onPick={onPick} />);
    await user.tab();
    await user.tab();
    await user.keyboard('{ArrowDown}');
    expect(active()).toBe('$.o');
    const space = () => fireEvent.keyDown(screen.getByRole('tree'), { key: ' ' });
    expect(space()).toBe(false); // prevented
    expect(onPick).not.toHaveBeenCalled();
    await user.keyboard('{ArrowDown}');
    expect(space()).toBe(false);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: '$.s' }));
    expect(screen.getByRole('tree')).toHaveFocus();
  });

  it('tells whether a row was chosen by pointer or moved to by keyboard', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Harness data='{"a":1,"b":2,"c":3}' onSelect={onSelect} />);
    await user.click(within(item('$.a')!).getByTestId('value'));
    expect(onSelect).toHaveBeenLastCalledWith('$.a', 'pointer');
    await user.keyboard('{ArrowDown}');
    expect(onSelect).toHaveBeenLastCalledWith('$.a', 'keyboard');
    await user.keyboard('{End}');
    expect(onSelect).toHaveBeenLastCalledWith('$.c', 'keyboard');
    await user.keyboard('{Home}');
    expect(onSelect).toHaveBeenLastCalledWith('$.a', 'keyboard');
  });

  it('deselects the selected row by a second click, and keeps the focus on the tree', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"a":1,"b":2}' />, { wrapper: Unstyled });
    await user.click(within(item('$.a')!).getByTestId('value'));
    expect(item('$.a')).toHaveAttribute('aria-selected', 'true');
    await user.click(within(item('$.a')!).getByTestId('name'));
    expect(item('$.a')).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tree')).not.toHaveAttribute('aria-activedescendant');
    expect(screen.getByRole('tree')).toHaveFocus();
    // Another row is selected by its first click.
    await user.click(within(item('$.a')!).getByTestId('value'));
    await user.click(within(item('$.b')!).getByTestId('value'));
    expect(item('$.b')).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps a selected object selected when its name or caret opens or closes it', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"o":{"a":1},"s":"x"}' />, { wrapper: Unstyled });
    await user.click(within(item('$.o')!).getByTestId('value'));
    expect(item('$.o')).toHaveAttribute('aria-selected', 'true');
    await user.click(within(item('$.o')!).getByTestId('name'));
    expect(item('$.o')).toHaveAttribute('aria-expanded', 'true');
    expect(item('$.o')).toHaveAttribute('aria-selected', 'true');
    await user.click(item('$.o')!.querySelector('.entity-tree__twisty')!);
    expect(item('$.o')).toHaveAttribute('aria-expanded', 'false');
    expect(item('$.o')).toHaveAttribute('aria-selected', 'true');
    // A plain click elsewhere on the row still deselects it.
    await user.click(within(item('$.o')!).getByTestId('value'));
    expect(item('$.o')).toHaveAttribute('aria-selected', 'false');
  });

  it('keeps a row selected after a double-click', async () => {
    const user = userEvent.setup();
    render(<Harness data='{"a":1,"b":2}' />, { wrapper: Unstyled });
    await user.dblClick(within(item('$.a')!).getByTestId('value'));
    expect(item('$.a')).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps the selected row when its box is ticked or a row action is used', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<Harness data='{"a":"x"}' onPick={onPick} />, { wrapper: Unstyled });
    await user.click(within(item('$.a')!).getByTestId('value'));
    await user.click(within(item('$.a')!).getByRole('checkbox', { hidden: true }));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(item('$.a')).toHaveAttribute('aria-selected', 'true');
    await user.click(within(item('$.a')!).getByRole('button', { name: 'Copy', hidden: true }));
    expect(item('$.a')).toHaveAttribute('aria-selected', 'true');
  });

  it('marks the searched text in names and values, keeping the text the same', () => {
    render(<Harness data='{"legJfk":"to JFK","n":12,"o":{"jfk":1}}' query="jfk" />);
    const marks = (id: string) => [...item(id)!.querySelectorAll('mark')].map((m) => m.textContent);
    expect(marks('$.legJfk')).toEqual(['Jfk', 'JFK']);
    expect(within(item('$.legJfk')!).getByTestId('value').textContent).toBe('"to JFK"');
    expect(marks('$.n')).toEqual([]);
    // A preview is not marked: only names and values of leaves are.
    expect(marks('$.o')).toEqual([]);
  });

  it('shows field names as text', () => {
    render(<Harness data='{"<b>x</b>":"<i>y</i>"}' />);
    expect(screen.getByText('<b>x</b>')).toBeInTheDocument();
    expect(screen.getByText('"<i>y</i>"')).toBeInTheDocument();
    expect(document.querySelector('b b, i')).toBeNull();
  });

  it('indents 18 px up to depth 6, then 8 px', () => {
    const deep = '{"a":{"b":{"c":{"d":{"e":{"f":{"g":{"h":1}}}}}}}}';
    const open = ['$.a', '$.a.b', '$.a.b.c', '$.a.b.c.d', '$.a.b.c.d.e', '$.a.b.c.d.e.f', '$.a.b.c.d.e.f.g'];
    render(<Harness data={deep} initiallyOpen={open} />);
    const indent = (id: string) => within(item(id)!).getByTestId('name').style.paddingLeft;
    expect(indent('$.a')).toBe('0px');
    expect(indent('$.a.b')).toBe('18px');
    expect(indent('$.a.b.c.d.e.f.g')).toBe('108px');
    expect(indent('$.a.b.c.d.e.f.g.h')).toBe('116px');
  });

  it('widens the name column with the depth on show', () => {
    const { container } = render(<Harness data='{"a":{"b":1}}' initiallyOpen={['$.a']} />);
    const box = container.querySelector<HTMLElement>('.entity-tree')!;
    expect(box.style.getPropertyValue('--entity-tree-name')).toBe('238px');
  });

  it('changes the width of the name column by keyboard', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness data='{"a":{"b":1}}' initiallyOpen={['$.a']} />);
    const width = () => container.querySelector<HTMLElement>('.entity-tree')!.style.getPropertyValue('--entity-tree-name');
    await user.tab();
    const separator = screen.getByRole('separator', { name: 'Width of the name column' });
    expect(separator).toHaveFocus();
    expect(separator.closest('[aria-hidden="true"]')).toBeNull();
    expect(separator).toHaveAttribute('aria-orientation', 'vertical');
    expect(separator).toHaveAttribute('aria-valuenow', '238');
    expect(separator).toHaveAttribute('aria-valuemin', '120');
    // Wider than half the tree (900 px here) would not show.
    expect(separator).toHaveAttribute('aria-valuemax', '450');
    await user.keyboard('{ArrowRight}');
    expect(separator).toHaveAttribute('aria-valuenow', '262');
    expect(width()).toBe('262px');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(separator).toHaveAttribute('aria-valuenow', '214');
    expect(width()).toBe('214px');
    await user.keyboard('{Home}');
    expect(separator).toHaveAttribute('aria-valuenow', '238');
    expect(width()).toBe('238px');
    // Alt+← is the browser's Back: left alone.
    const back = fireEvent.keyDown(separator, { key: 'ArrowLeft', altKey: true });
    expect(back).toBe(true);
    expect(separator).toHaveAttribute('aria-valuenow', '238');
    await user.tab();
    expect(screen.getByRole('tree')).toHaveFocus();
  });

  it('changes the width of the name column by clicks, without dragging', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness data='{"a":1}' />);
    const width = () => container.querySelector<HTMLElement>('.entity-tree')!.style.getPropertyValue('--entity-tree-name');
    const separator = screen.getByRole('separator', { name: 'Width of the name column' });
    await user.click(separator);
    expect(width()).toBe('244px');
    // Past the widest it starts again at the narrowest, so every width is reachable.
    for (let i = 0; i < 10; i++) await user.click(separator);
    expect(width()).toBe('120px');
    await user.dblClick(separator);
    expect(width()).toBe('220px');
  });
});

describe('Tree when scrolled', () => {
  it('names the parents of the first visible row, each leading to it', async () => {
    const data = JSON.stringify({ a: { items: Array.from({ length: 500 }, (_, i) => i) } });
    render(<Harness data={data} initiallyOpen={['$.a', '$.a.items']} />);
    expect(screen.queryByRole('group', { name: 'Parents of the first row' })).toBeNull();
    const tree = screen.getByRole('tree');
    tree.scrollTop = 3000;
    fireEvent.scroll(tree);
    const line = await screen.findByRole('group', { name: 'Parents of the first row' });
    const parts = within(line).getAllByRole('button');
    expect(parts.map((b) => b.textContent)).toEqual(['a', 'items']);
    fireEvent.click(parts[1]);
    expect(active()).toBe('$.a.items');
  });
});
