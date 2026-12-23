import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Version } from './lib/versions';
import { whenText } from './timeline/format';
import { CompareWith, type CompareWithProps } from './CompareWith';

const version = (n: number, tx: string, more: Partial<Version> = {}): Version => ({
  number: n,
  transactionId: tx,
  time: `2026-12-0${n}T10:00:00Z`,
  person: `p${n}`,
  kind: n === 1 ? 'created' : 'saved',
  transitions: [],
  ...more,
});
const DELETED: Version = { number: 4, kind: 'deleted', time: '2026-12-05T10:00:00Z', person: 'bob', transitions: [] };
const VERSIONS = [version(1, 'a'), version(2, 'b', { transitions: ['SEND'] }), version(3, 'c'), DELETED];

const onChoose = vi.fn();
const onRetry = vi.fn();
const onStep = vi.fn();
const onOnly = vi.fn();

function setup(props: Partial<CompareWithProps> = {}) {
  return render(
    <CompareWith
      active
      versions={VERSIONS}
      shown="c"
      other={VERSIONS[1]}
      onChoose={onChoose}
      state="ready"
      onRetry={onRetry}
      at={-1}
      count={3}
      onStep={onStep}
      only={false}
      onOnly={onOnly}
      {...props}
    />,
  );
}

const live = () => document.querySelector('[aria-live="polite"]')!;

describe('CompareWith', () => {
  it('says how many changes there are, in a polite live region', () => {
    const { rerender } = setup();
    expect(live()).toHaveTextContent(/^3 changes$/);
    rerender(
      <CompareWith
        active versions={VERSIONS} shown="c" other={VERSIONS[1]} onChoose={onChoose} state="ready"
        onRetry={onRetry} at={-1} count={1} onStep={onStep} only={false} onOnly={onOnly}
      />,
    );
    expect(live()).toHaveTextContent(/^1 change$/);
    rerender(
      <CompareWith
        active versions={VERSIONS} shown="c" other={VERSIONS[1]} onChoose={onChoose} state="ready"
        onRetry={onRetry} at={1} count={3} onStep={onStep} only={false} onOnly={onOnly}
      />,
    );
    expect(live()).toHaveTextContent(/^2 of 3 changes$/);
  });

  it('says "No differences" in words, without arrows or Only changes', () => {
    setup({ count: 0 });
    expect(live()).toHaveTextContent(/^No differences$/);
    expect(screen.queryByRole('button', { name: 'Next change' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Only changes' })).toBeNull();
  });

  it('says "Comparing…" while the other version loads, never 0 changes', () => {
    setup({ state: 'loading', count: 0 });
    expect(live()).toHaveTextContent(/^Comparing…$/);
    expect(screen.queryByText(/0 changes|No differences/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next change' })).toBeNull();
  });

  it('says when the other version could not be loaded, and tries again', async () => {
    const user = userEvent.setup();
    setup({ state: 'failed', count: 0 });
    expect(live()).toHaveTextContent('Version 2 could not be loaded.');
    expect(screen.queryByText(/changes|No differences/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('steps with the arrows and offers Only changes as a toggle', async () => {
    const user = userEvent.setup();
    setup({ only: true });
    await user.click(screen.getByRole('button', { name: 'Next change' }));
    expect(onStep).toHaveBeenLastCalledWith(1);
    await user.click(screen.getByRole('button', { name: 'Previous change' }));
    expect(onStep).toHaveBeenLastCalledWith(-1);
    const only = screen.getByRole('button', { name: 'Only changes' });
    expect(only).toHaveAttribute('aria-pressed', 'true');
    await user.click(only);
    expect(onOnly).toHaveBeenCalled();
  });

  it('lists the other versions with number, transition, time and person, leaving out the shown one and the deletion', () => {
    setup();
    const select = screen.getByRole('combobox', { name: 'Compare with' });
    fireEvent.mouseDown(select);
    const listed = [...document.querySelectorAll('.ant-select-item-option')].map((el) => el.textContent);
    expect(listed).toEqual([
      `version 2, SEND, ${whenText(VERSIONS[1].time)}, p2`,
      `version 1, Created, ${whenText(VERSIONS[0].time)}, p1`,
    ]);
    fireEvent.click(document.querySelector('.ant-select-item-option[title^="version 1,"]')!);
    expect(onChoose).toHaveBeenCalledWith('a');
  });

  it('shows the version compared with as chosen', () => {
    setup();
    const group = screen.getByRole('group', { name: 'Comparison' });
    expect(within(group).getByText(`version 2, SEND, ${whenText(VERSIONS[1].time)}, p2`)).toBeInTheDocument();
  });

  it('keeps only an empty live region while not comparing', () => {
    setup({ active: false });
    expect(live()).toBeEmptyDOMElement();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
