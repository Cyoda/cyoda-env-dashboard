import React, { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rawRender, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Unstyled } from '../../../components/__tests__/unstyled';
import type { Mark, Version } from '../lib/versions';
import { fakeLayout } from '../tree/testLayout';
import type { TimeOptions } from './format';
import { Timeline, type TimelineProps } from './Timeline';

const render = (ui: React.ReactElement) => rawRender(ui, { wrapper: Unstyled });

// Every element is 900 px wide and 600 px tall here: 8 versions fit on the line.
fakeLayout();

const Y = new Date().getFullYear();
const at = (day: number, hour = 12, year = Y) => `${year}-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`;

const version = (n: number, more: Partial<Version> = {}): Version => ({
  number: n,
  transactionId: `t${n}`,
  time: at(14),
  person: `p${n}`,
  kind: n === 1 ? 'created' : 'saved',
  transitions: [],
  state: 'NEW',
  ...more,
});
const THREE = [
  version(1, { time: at(14, 9) }),
  version(2, { time: at(14, 11), transitions: ['SEND'], state: 'SENT' }),
  version(3, { time: at(15, 10), person: 'ada', transitions: ['PAY'], state: 'PAID' }),
];
const many = (count: number) => Array.from({ length: count }, (_, i) => version(i + 1, { time: at(1 + (i % 28)) }));
const DELETED: Version = { number: 4, kind: 'deleted', time: at(16, 8), person: 'bob', transitions: [] };

// Times in UTC, so that the days and hours do not depend on where the tests run.
const UTC: TimeOptions = { timeZone: 'UTC' };
const onOpen = vi.fn();
const onRetry = vi.fn();
const onOpenEvents = vi.fn();
const onCopy = vi.fn();

/** The page holds the person's pick of Line or List. */
function Harness(props: Partial<TimelineProps>) {
  const [layout, setLayout] = useState<'line' | 'list'>();
  return (
    <Timeline
      versions={THREE}
      shown="t3"
      onRetry={onRetry}
      onOpen={onOpen}
      onCopy={onCopy}
      layout={layout}
      onLayout={setLayout}
      time={UTC}
      {...props}
    />
  );
}

const box = () => screen.getByRole('listbox', { name: 'Versions' });
const options = () => within(box()).getAllByRole('option');
const option = (name: RegExp | string) => within(box()).getByRole('option', { name });
const filter = () => screen.queryByRole('searchbox', { name: 'Filter by person, transition, state or date' });
const pick = (name: 'Line' | 'List') => userEvent.click(screen.getByRole('radio', { name }).closest('label')!);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Timeline layout', () => {
  it('is a line while every version fits, a list otherwise', () => {
    const { unmount } = render(<Harness />);
    expect(box()).toHaveAttribute('aria-orientation', 'horizontal');
    expect(filter()).toBeNull();
    unmount();
    render(<Harness versions={many(20)} shown="t20" />);
    expect(box()).toHaveAttribute('aria-orientation', 'vertical');
    expect(filter()).toBeInTheDocument();
  });

  it('measures its width once the versions arrive', () => {
    const { rerender } = render(<Harness versions={[]} shown={undefined} />);
    expect(screen.queryByRole('listbox')).toBeNull();
    rerender(<Harness versions={many(20)} shown="t20" />);
    expect(box()).toHaveAttribute('aria-orientation', 'vertical');
  });

  it('counts the deletion as an entry', () => {
    // 8 versions fit in 900 px (832 px); with the deletion, 9 do not (936 px).
    const { unmount } = render(<Harness versions={many(8)} shown="t8" />);
    expect(box()).toHaveAttribute('aria-orientation', 'horizontal');
    unmount();
    render(<Harness versions={many(8)} shown="t8" deleted={DELETED} />);
    expect(box()).toHaveAttribute('aria-orientation', 'vertical');
  });

  it('follows the pick of Line or List over the width', async () => {
    render(<Harness versions={many(20)} shown="t20" />);
    expect(screen.getByRole('radio', { name: 'List' })).toBeChecked();
    await pick('Line');
    expect(box()).toHaveAttribute('aria-orientation', 'horizontal');
    await pick('List');
    expect(box()).toHaveAttribute('aria-orientation', 'vertical');
  });
});

describe('Timeline entries', () => {
  it('names number, transition, state, time and person of each version', () => {
    render(<Harness />);
    expect(options()).toHaveLength(3);
    const second = option(/^Version 2,/);
    expect(second).toHaveAccessibleName(/^Version 2, SEND, SENT, 14 Dec \d\d:\d\d, p2$/);
    expect(second).toHaveTextContent('2 SEND');
    expect(second).toHaveTextContent('SENT');
    expect(second).toHaveTextContent('p2');
    expect(option(/^Version 1,/)).toHaveAccessibleName(/^Version 1, Created, NEW,/);
  });

  it('marks the version shown as selected', () => {
    render(<Harness shown="t2" />);
    expect(option(/^Version 2,/)).toHaveAttribute('aria-selected', 'true');
    expect(option(/^Version 3,/)).toHaveAttribute('aria-selected', 'false');
  });

  it('opens a version on click', async () => {
    render(<Harness />);
    await userEvent.click(option(/^Version 1,/));
    expect(onOpen).toHaveBeenCalledWith('t1');
  });

  it('shows the deletion last, without a number, and it cannot be opened', async () => {
    render(<Harness deleted={DELETED} />);
    const all = options();
    expect(all).toHaveLength(4);
    const gone = all[3];
    expect(gone).toHaveAccessibleName(/^Deleted, 16 Dec \d\d:\d\d, bob$/);
    expect(gone).toHaveAttribute('aria-disabled', 'true');
    expect(gone).toHaveTextContent(/^Deleted/);
    await userEvent.click(gone);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('lists the newest first, the deletion at the top', async () => {
    render(<Harness deleted={DELETED} />);
    await pick('List');
    expect(options().map((o) => o.getAttribute('aria-label')?.split(',')[0])).toEqual([
      'Deleted', 'Version 3', 'Version 2', 'Version 1',
    ]);
  });

  it('offers the workflow events only when it can open them', async () => {
    const { rerender } = render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Workflow events' })).toBeNull();
    rerender(<Harness onOpenEvents={onOpenEvents} />);
    await userEvent.click(screen.getByRole('button', { name: 'Workflow events' }));
    expect(onOpenEvents).toHaveBeenCalled();
  });
});

describe('Timeline marks', () => {
  const MARKS: ReadonlyMap<string, Mark> = new Map<string, Mark>([['t1', 'changed'], ['t2', 'same'], ['t3', 'unknown']]);

  it('tells screen readers and eyes apart the three marks', () => {
    render(<Harness marks={MARKS} />);
    expect(option(/^Version 1,/)).toHaveAccessibleName(/, changed this field$/);
    expect(option(/^Version 2,/)).toHaveAccessibleName(/, did not change it$/);
    expect(option(/^Version 3,/)).toHaveAccessibleName(/, not compared yet$/);
    const shapes = options().map((o) => o.querySelector('[data-mark]')!.getAttribute('data-mark'));
    expect(shapes).toEqual(['changed', 'same', 'unknown']);
    const classes = options().map((o) => o.querySelector('[data-mark]')!.className);
    expect(new Set(classes).size).toBe(3);
  });

  it('marks a version missing from the map as not compared yet', () => {
    render(<Harness marks={new Map<string, Mark>([['t1', 'changed']])} />);
    expect(option(/^Version 2,/)).toHaveAccessibleName(/, not compared yet$/);
  });

  it('shows the legend only with a field selected', () => {
    const { rerender } = render(<Harness />);
    expect(screen.queryByRole('list', { name: 'What the marks say' })).toBeNull();
    expect(option(/^Version 1,/)).not.toHaveAccessibleName(/field|change|compared/);
    rerender(<Harness marks={MARKS} />);
    const legend = screen.getByRole('list', { name: 'What the marks say' });
    expect(within(legend).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'changed this field', 'did not change it', 'not compared yet',
    ]);
  });
});

describe('Timeline list', () => {
  const DAYS = [
    version(1, { time: at(13, 9) }),
    version(2, { time: at(14, 9), transitions: ['SEND'], state: 'SENT', person: 'ada' }),
    version(3, { time: at(14, 11), transitions: ['PAY'], state: 'PAID' }),
  ];

  it('groups by day, newest first, with a heading each', async () => {
    render(<Harness versions={DAYS} />);
    await pick('List');
    const headings = screen.getAllByTestId('day').map((h) => h.textContent);
    expect(headings).toHaveLength(2);
    expect(headings[0]).toMatch(/14 December$/);
    expect(headings[1]).toMatch(/13 December$/);
  });

  it('filters by person, transition, state or date', async () => {
    const user = userEvent.setup();
    render(<Harness versions={DAYS} />);
    await pick('List');
    const names = () => options().map((o) => o.getAttribute('aria-label')?.split(',')[0]);
    const cases: [string, string[]][] = [
      ['ada', ['Version 2']],
      ['pay', ['Version 3']],
      ['sent', ['Version 2']],
      ['13 Dec', ['Version 1']],
      [`${Y}-12-14`, ['Version 3', 'Version 2']],
    ];
    for (const [text, expected] of cases) {
      await user.clear(filter()!);
      await user.type(filter()!, text);
      expect(names(), text).toEqual(expected);
    }
    await user.clear(filter()!);
    await user.type(filter()!, 'nobody');
    expect(within(box()).queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('No version matches.')).toBeInTheDocument();
    // Nothing to move to: no Tab stop.
    expect(box()).not.toHaveAttribute('tabindex');
    await user.clear(filter()!);
    expect(box()).toHaveAttribute('tabindex', '0');
  });

  it('draws fewer than 100 entries of 5,000 versions', () => {
    render(<Harness versions={many(5000)} shown="t5000" />);
    expect(box()).toHaveAttribute('aria-orientation', 'vertical');
    const drawn = options().length;
    expect(drawn).toBeGreaterThan(0);
    expect(drawn).toBeLessThan(100);
  });
});

describe('Timeline times', () => {
  it('names the zone once and gives UTC in the tooltip', () => {
    render(<Harness />);
    expect(screen.getAllByText('Times in UTC')).toHaveLength(1);
    expect(option(/^Version 2,/)).toHaveAttribute('title', expect.stringMatching(new RegExp(`^Version 2, ${Y}-12-14 11:00 UTC`)));
  });

  it('writes the year only when it is not this year', () => {
    render(<Harness versions={[version(1, { time: at(14, 12, Y - 1) }), version(2, { time: at(14, 12) })]} shown="t2" />);
    expect(option(/^Version 1,/)).toHaveAccessibleName(new RegExp(`14 Dec ${Y - 1} \\d\\d:\\d\\d`));
    expect(option(/^Version 2,/)).not.toHaveAccessibleName(new RegExp(String(Y)));
  });
});

describe('Timeline keys', () => {
  it('opens the previous and next version with [ and ]', async () => {
    const user = userEvent.setup();
    render(<Harness shown="t2" />);
    await user.keyboard('[[');
    expect(onOpen).toHaveBeenLastCalledWith('t1');
    await user.keyboard(']');
    expect(onOpen).toHaveBeenLastCalledWith('t3');
  });

  it('does not step past the ends, nor onto the deletion', async () => {
    const user = userEvent.setup();
    render(<Harness shown="t3" deleted={DELETED} />);
    await user.keyboard(']');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('ignores [ and ] while typing in a field', async () => {
    const user = userEvent.setup();
    render(<Harness versions={many(20)} shown="t10" />);
    // `[[` types one `[` in user-event.
    await user.type(filter()!, '[[]');
    expect(filter()).toHaveValue('[]');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('opens with [ and ] while Line or List has the focus', async () => {
    const user = userEvent.setup();
    render(<Harness shown="t2" />);
    screen.getByRole('radio', { name: 'Line' }).focus();
    // `[[` is one `[` in user-event.
    await user.keyboard('[[');
    expect(onOpen).toHaveBeenLastCalledWith('t1');
  });

  it('ignores [ and ] in a dialog and in a hidden tab', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <>
        <div role="dialog" aria-label="Other">
          <button type="button">In the dialog</button>
        </div>
        <Harness shown="t2" />
      </>,
    );
    screen.getByRole('button', { name: 'In the dialog' }).focus();
    await user.keyboard('[[');
    expect(onOpen).not.toHaveBeenCalled();
    (document.activeElement as HTMLElement).blur();
    container.classList.add('ant-tabs-tabpane-hidden');
    await user.keyboard('[[');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('is one Tab stop; the arrow keys move inside and Enter opens', async () => {
    const user = userEvent.setup();
    render(<Harness shown="t2" />);
    expect(box()).toHaveAttribute('tabindex', '0');
    for (const o of options()) expect(o).not.toHaveAttribute('tabindex');
    box().focus();
    const active = () => document.getElementById(box().getAttribute('aria-activedescendant')!);
    expect(active()).toBe(option(/^Version 2,/));
    await user.keyboard('{ArrowRight}');
    expect(active()).toBe(option(/^Version 3,/));
    await user.keyboard('{Home}');
    expect(active()).toBe(option(/^Version 1,/));
    expect(onOpen).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledWith('t1');
    expect(box()).toHaveFocus();
  });

  it('lands on the deletion but does not open it', async () => {
    const user = userEvent.setup();
    render(<Harness shown="t3" deleted={DELETED} />);
    box().focus();
    await user.keyboard('{End}{Enter}');
    expect(document.getElementById(box().getAttribute('aria-activedescendant')!)).toHaveAccessibleName(/^Deleted/);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('moves up and down in the list', async () => {
    const user = userEvent.setup();
    render(<Harness versions={many(20)} shown="t20" />);
    box().focus();
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(onOpen).toHaveBeenCalledWith('t18');
  });
});

describe('Timeline steps', () => {
  it('keeps the focus on › when the next version is the last one', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness shown="t2" />);
    const next = screen.getByRole('button', { name: 'Next version' });
    next.focus();
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenLastCalledWith('t3');
    rerender(<Harness shown="t3" />);
    const after = screen.getByRole('button', { name: 'Next version' });
    expect(after).toHaveAttribute('aria-disabled', 'true');
    expect(after).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('keeps the focus on ‹ at the first version, and does nothing there', async () => {
    const user = userEvent.setup();
    render(<Harness shown="t1" />);
    const previous = screen.getByRole('button', { name: 'Previous version' });
    expect(previous).toHaveAttribute('aria-disabled', 'true');
    await user.click(previous);
    expect(previous).toHaveFocus();
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('Timeline failures', () => {
  it('says the versions could not be loaded, offers to try again, and still shows what it has', async () => {
    render(<Harness failed="versions" />);
    expect(screen.getByRole('alert')).toHaveTextContent('The versions could not be loaded.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
    expect(options()).toHaveLength(3);
  });
});

describe('Timeline transactions', () => {
  const tx = (n: number) => `${n}e283388-ffc1-11f1-a7ca-d61d8f73fba7`;
  const FULL = THREE.map((v) => ({ ...v, transactionId: tx(v.number) }));
  const copies = () => screen.getAllByRole('button', { name: /^Copy transaction id / });
  const copyOf = (n: number) => screen.getByRole('button', { name: `Copy transaction id ${tx(n)}` });

  it('shows the first 8 characters of each transaction, with a copy button outside the options; a deletion has none', () => {
    render(<Harness versions={FULL} shown={tx(3)} deleted={DELETED} />);
    expect(copies()).toHaveLength(3);
    expect(copyOf(2)).toHaveTextContent(/^2e283388$/);
    // A button inside an option is a control inside a control.
    for (const o of options()) expect(within(o).queryAllByRole('button')).toHaveLength(0);
    expect(box().contains(copyOf(2))).toBe(false);
  });

  it('writes time and person on one line, and the loopback of a plain save', () => {
    render(<Harness versions={[...THREE, version(4, { time: at(15, 12), person: 'bob' })]} shown="t4" />);
    expect(option(/^Version 2,/)).toHaveTextContent('14 Dec 11:00 · p2');
    expect(option(/^Version 4,/)).toHaveTextContent('4 loopback');
    expect(option(/^Version 4,/)).toHaveAccessibleName(/^Version 4, loopback, NEW,/);
  });

  it('reads loopback first when the save ran only automatic transitions, on the line and in the list', async () => {
    const auto = version(4, { time: at(15, 12), transitions: ['Auto', 'Next'], loopback: true });
    render(<Harness versions={[...THREE, auto]} shown="t4" />);
    expect(option(/^Version 4,/)).toHaveTextContent('4 loopback, then Auto, Next');
    expect(option(/^Version 4,/)).toHaveAccessibleName(/^Version 4, loopback, then Auto, Next, NEW,/);
    await pick('List');
    expect(option(/^Version 4,/)).toHaveTextContent(/^4loopback, then Auto, NextNEW/);
  });

  it('names in the tooltip who executed a change made on someone else\'s behalf', () => {
    const versions = [version(1, { executedBy: 'p1' }), version(2, { person: 'ada', executedBy: 'obo-client' })];
    render(<Harness versions={versions} shown="t2" />);
    expect(option(/^Version 2,/)).toHaveAttribute('title', expect.stringMatching(/, ada, executed by obo-client$/));
    expect(option(/^Version 1,/)).toHaveAttribute('title', expect.stringMatching(/, p1$/));
  });

  it('copies the full id on a click, without opening the version or moving the focus', async () => {
    const user = userEvent.setup();
    render(<Harness versions={FULL} shown={tx(3)} />);
    box().focus();
    await user.click(copyOf(1));
    expect(onCopy).toHaveBeenCalledWith(tx(1));
    expect(onOpen).not.toHaveBeenCalled();
    expect(box()).toHaveFocus();
  });

  it('is one Tab stop after the versions: the copy of the version the arrows are on, which shows the full id and copies with Enter', async () => {
    const user = userEvent.setup();
    render(<Harness versions={FULL} shown={tx(2)} />);
    box().focus();
    await user.keyboard('{ArrowRight}');
    await user.tab();
    expect(copyOf(3)).toHaveFocus();
    expect(copies().filter((c) => c.tabIndex === 0)).toEqual([copyOf(3)]);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(tx(3));
    await user.keyboard('{Enter}');
    expect(onCopy).toHaveBeenCalledWith(tx(3));
    expect(onOpen).not.toHaveBeenCalled();
    expect(copyOf(3)).toHaveFocus();
    await user.tab({ shift: true });
    expect(box()).toHaveFocus();
  });

  it('lists in columns #, Transition, State, When, By and Transaction, the full id with its copy button', async () => {
    render(<Harness versions={FULL} shown={tx(3)} />);
    await pick('List');
    expect(screen.getByTestId('columns').textContent).toBe('#TransitionStateWhenByTransaction');
    expect(copyOf(2)).toHaveTextContent(new RegExp(`^${tx(2)}$`));
    expect(option(/^Version 2,/)).toHaveTextContent(/^2SENDSENT11:00p2$/);
  });

  it('keeps the focused copy button while the list scrolls far away', async () => {
    const user = userEvent.setup();
    const versions = many(200).map((v) => ({ ...v, transactionId: tx(v.number) }));
    const { rerender } = render(<Harness versions={versions} shown={tx(200)} />);
    box().focus();
    await user.tab();
    expect(copyOf(200)).toHaveFocus();
    // `[` opened the version before: the arrows are on it now, the focus is still on this copy.
    rerender(<Harness versions={versions} shown={tx(199)} />);
    const scroller = box().parentElement!;
    scroller.scrollTop = 150 * 48;
    fireEvent.scroll(scroller);
    expect(copyOf(200)).toHaveFocus();
  });
});
