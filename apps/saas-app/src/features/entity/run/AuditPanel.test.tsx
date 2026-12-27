import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ExactNumber } from '../../../api/exactJson';
import type { AuditEvent } from '../../../api/instances';
import { secondText } from '../../../components/time';
import { Unstyled } from '../../../components/__tests__/unstyled';
import type { Run } from '../lib/audit';
import type { Version } from '../lib/versions';
import { AuditPanel, type AuditPanelProps } from './AuditPanel';

const T = '2026-01-02T10:00:07.000000Z';
const version = (number: number, transactionId: string | undefined, more: Partial<Version> = {}): Version => ({
  number, transactionId, time: T, person: 'ada', kind: 'saved', transitions: [], ...more,
});
const ev = (eventType: string, data: unknown, more: Partial<AuditEvent> = {}): AuditEvent => ({
  auditEventType: 'StateMachine', severity: 'INFO', utcTime: T, transactionId: 'x', eventType, data, ...more,
});
const make = (transition: string, from: string, newState: string) => ev('TRANSITION_MAKE', { transition, newState }, { state: from });
const run = (transactionId: string, versions: Version[], steps: AuditEvent[] = []): Run => ({ transactionId, versions, steps });

const ID = '01234567-89ab-cdef-0123-456789abcdef';
const RUN = run(ID, [version(4, ID)], [ev('WORKFLOW_FOUND', { workflowName: 'wf' }), make('ship', 'APPROVED', 'SHIPPED')]);

function props(more: Partial<AuditPanelProps>): AuditPanelProps {
  return {
    scope: 'version', onScope: vi.fn(), severity: 'ALL', onSeverity: vi.fn(), runs: [RUN], later: [], onChoose: vi.fn(),
    onOpenVersion: vi.fn(), onCopy: vi.fn(), loading: false, failed: false, onRetry: vi.fn(), cut: false, onHide: vi.fn(), ...more,
  };
}
const show = (more: Partial<AuditPanelProps> = {}) => {
  const given = props(more);
  return { ...given, ...render(<AuditPanel {...given} />, { wrapper: Unstyled }) };
};
const panel = () => screen.getByRole('region', { name: 'State machine audit' });
const step = (name: RegExp) => screen.getByRole('button', { name });
const headings = () => within(panel()).queryAllByRole('heading', { level: 3 }).map((h) => h.textContent);

describe('AuditPanel', () => {
  it('chooses the scope and the severity', () => {
    const { onScope, onSeverity } = show();
    const scope = within(panel()).getByRole('radiogroup', { name: 'Events of' });
    expect(within(scope).getByRole('radio', { name: 'This version' })).toBeChecked();
    fireEvent.click(within(scope).getByRole('radio', { name: 'All versions' }));
    expect(onScope).toHaveBeenCalledWith('all');
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Severity' }));
    for (const name of ['DEBUG', 'INFO', 'WARN', 'ERROR']) expect(screen.getByTitle(name)).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('ERROR'));
    expect(onSeverity).toHaveBeenCalledWith('ERROR');
  });

  describe('the heading of a run', () => {
    it('has the version, the time, the person and the transaction, to copy', () => {
      const { onCopy } = show();
      expect(headings()).toEqual(['Version 4']);
      expect(screen.getByText(secondText(T))).toBeInTheDocument();
      expect(screen.getByText('ada')).toBeInTheDocument();
      expect(screen.getByTitle(ID)).toHaveTextContent('01234567');
      fireEvent.click(screen.getByRole('button', { name: 'Copy transaction id' }));
      expect(onCopy).toHaveBeenCalledWith(ID);
    });

    it('leads to its version among all versions', () => {
      const { onOpenVersion } = show({ scope: 'all' });
      fireEvent.click(screen.getByRole('button', { name: 'Version 4' }));
      expect(onOpenVersion).toHaveBeenCalledWith(ID);
    });

    it('is no link for this version, a deletion and a run without a version', () => {
      const { rerender } = show();
      expect(screen.queryByRole('button', { name: 'Version 4' })).toBeNull();
      const gone = version(5, undefined, { kind: 'deleted', deletedIn: 'd' });
      rerender(<AuditPanel {...props({ scope: 'all', runs: [RUN, run('x', [], [ev('X', {}, { actor: { name: 'timer' } })]), run('d', [gone])] })} />);
      expect(headings()).toEqual(['Version 4', 'No new version', 'Version 5, deleted']);
      expect(screen.queryByRole('button', { name: 'No new version' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Version 5, deleted' })).toBeNull();
      expect(screen.getByText('timer')).toBeInTheDocument();
    });

    // An entity has a version: without any, the versions are not known.
    it('does not say "No new version" while the versions are not known', () => {
      const unknown = run('x', [], [ev('X', {})]);
      const { rerender } = show({ runs: [unknown] });
      expect(headings()).toEqual(['This version']);
      rerender(<AuditPanel {...props({ scope: 'all', runs: [unknown] })} />);
      expect(headings()).toEqual(['Version not known']);
    });
  });

  describe('a run that saved the entity more than once', () => {
    const twice = run('t3', [version(3, 't3'), version(4, 't4')], [make('go', 'A', 'B')]);
    const NOTE = 'This run saved the entity more than once: versions 3 and 4.';

    it('is there once, and each of its versions can be chosen', () => {
      const { onOpenVersion, onCopy } = show({ scope: 'all', runs: [twice] });
      expect(headings()).toEqual(['Versions 3 and 4']);
      expect(screen.getByText(NOTE)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Version 4' }));
      expect(onOpenVersion).toHaveBeenCalledWith('t4');
      fireEvent.click(screen.getByRole('button', { name: 'Version 3' }));
      expect(onOpenVersion).toHaveBeenCalledWith('t3');
      fireEvent.click(screen.getByRole('button', { name: 'Copy transaction id of version 4' }));
      expect(onCopy).toHaveBeenCalledWith('t4');
    });

    it('says so for one of them, without links', () => {
      show({ runs: [twice] });
      expect(headings()).toEqual(['Versions 3 and 4']);
      expect(screen.getByText(NOTE)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Version 3' })).toBeNull();
    });
  });

  describe('a step', () => {
    it('opens and closes', () => {
      const { onChoose, rerender } = show();
      expect(step(/ship: APPROVED → SHIPPED/)).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(step(/ship: APPROVED/));
      expect(onChoose).toHaveBeenLastCalledWith({ transactionId: ID, index: 1 });
      rerender(<AuditPanel {...props({ onChoose, chosen: { transactionId: ID, index: 1 } })} />);
      expect(step(/ship: APPROVED/)).toHaveAttribute('aria-expanded', 'true');
      expect(step(/Workflow wf chosen/)).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(step(/ship: APPROVED/));
      expect(onChoose).toHaveBeenLastCalledWith(undefined);
    });

    it('shows its data with every digit, to copy, and its type and actor', () => {
      const data = { id: new ExactNumber('12345678901234567890'), price: new ExactNumber('1.0') };
      const { onCopy } = show({
        runs: [run(ID, [version(4, ID)], [ev('NEW_KIND', data, { details: 'Something new', actor: { name: 'robot' } })])],
        chosen: { transactionId: ID, index: 0 },
      });
      const text = '{\n  "id": 12345678901234567890,\n  "price": 1.0\n}';
      expect(document.querySelector('pre')!.textContent).toBe(text);
      expect(screen.getByText('NEW_KIND')).toBeInTheDocument();
      expect(screen.getByText('robot')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Copy data' }));
      expect(onCopy).toHaveBeenCalledWith(text);
    });

    it('opens without data too', () => {
      show({ runs: [run(ID, [version(4, ID)], [ev('NEW_KIND', undefined)])], chosen: { transactionId: ID, index: 0 } });
      expect(screen.getByText('This event has no data.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Copy data' })).toBeNull();
    });

    it('shows a severity other than INFO, and a time other than that of its run', () => {
      const other = '2026-01-02T10:00:09Z';
      show({ runs: [run(ID, [version(4, ID)], [ev('A1', {}), ev('B1', {}, { severity: 'ERROR', utcTime: other })])] });
      expect(step(/A1/)).not.toHaveTextContent(/INFO|:07/);
      expect(step(/B1/)).toHaveTextContent('ERROR');
      expect(step(/B1/)).toHaveTextContent(secondText(other));
    });
  });

  it('filters by severity and keeps the places of the steps', () => {
    const steps = [ev('A1', {}), ev('B1', {}, { severity: 'ERROR' })];
    const { onChoose } = show({
      scope: 'all', severity: 'ERROR', runs: [run('a', [version(1, 'a')], steps), run('b', [version(2, 'b')], [ev('C1', {})]), run('c', [version(3, 'c')])],
    });
    expect(screen.queryByRole('button', { name: /A1/ })).toBeNull();
    fireEvent.click(step(/B1/));
    expect(onChoose).toHaveBeenCalledWith({ transactionId: 'a', index: 1 });
    expect(screen.getAllByText('No events of this severity.')).toHaveLength(1);
    expect(screen.getAllByText('cyoda-go has no events for this version.')).toHaveLength(1);
  });

  it('says when the order is not certain', () => {
    show({ runs: [run(ID, [version(4, ID)], [make('a', 'A', 'B'), make('c', 'C', 'D')])] });
    expect(screen.getByText('cyoda-go does not give the order of these steps for certain.')).toBeInTheDocument();
  });

  it('leads to later events without a new version, and puts the focus on them', () => {
    const later = run('x', [], [ev('X1', {}), ev('X2', {})]);
    function Page() {
      const [scope, setScope] = useState<'version' | 'all'>('version');
      return <AuditPanel {...props({ scope, onScope: setScope, runs: scope === 'all' ? [RUN, later] : [RUN], later: scope === 'all' ? [] : [later] })} />;
    }
    render(<Page />, { wrapper: Unstyled });
    fireEvent.click(screen.getByRole('button', { name: '2 later events without a new version' }));
    expect(screen.getByRole('heading', { name: 'No new version' })).toHaveFocus();
  });

  it('counts one later event as one', () => {
    show({ later: [run('x', [], [ev('X1', {})])] });
    expect(screen.getByRole('button', { name: '1 later event without a new version' })).toBeInTheDocument();
  });

  describe('of a long history', () => {
    const runs = Array.from({ length: 120 }, (_, i) => run(`t${i + 1}`, [version(i + 1, `t${i + 1}`)], [ev(`E${i + 1}`, {})]));

    it('draws the newest 50 runs, and 50 older at a time', () => {
      show({ scope: 'all', runs });
      expect(headings()).toHaveLength(50);
      expect(headings()[0]).toBe('Version 71');
      fireEvent.click(screen.getByRole('button', { name: 'Show 50 older' }));
      expect(headings()).toHaveLength(100);
      fireEvent.click(screen.getByRole('button', { name: 'Show 20 older' }));
      expect(headings()).toHaveLength(120);
      expect(screen.queryByRole('button', { name: /older/ })).toBeNull();
      // The button that had the focus is gone.
      expect(screen.getByRole('heading', { name: 'Version 1' })).toHaveFocus();
    });

    it('draws an older run whose step is chosen', () => {
      show({ scope: 'all', runs, chosen: { transactionId: 't10', index: 0 } });
      expect(headings()[0]).toBe('Version 10');
      expect(screen.getByRole('button', { name: 'Show 9 older' })).toBeInTheDocument();
    });

    it('draws an older run that gets the focus', () => {
      const x = run('x', [], [ev('X1', {})]);
      const { rerender } = show({ later: [x] });
      fireEvent.click(screen.getByRole('button', { name: /later event/ }));
      rerender(<AuditPanel {...props({ scope: 'all', runs: [...runs.slice(0, 9), x, ...runs.slice(9)] })} />);
      expect(screen.getByRole('heading', { name: 'No new version' })).toHaveFocus();
      // Not every run since then: the newer ones are offered.
      expect(headings()).toHaveLength(50);
      fireEvent.click(screen.getByRole('button', { name: 'Show 50 newer' }));
      expect(headings()).toHaveLength(100);
      fireEvent.click(screen.getByRole('button', { name: 'Show 12 newer' }));
      expect(headings().at(-1)).toBe('Version 120');
      expect(screen.queryByRole('button', { name: /newer/ })).toBeNull();
      expect(screen.getByRole('heading', { name: 'Version 109' })).toHaveFocus();
    });
  });

  it('says that older events are not shown, and does not say that a version has none', () => {
    const runs = [run('a', [version(1, 'a')]), run('b', [version(2, 'b')], [ev('X1', {})]), run('c', [version(3, 'c')])];
    const { rerender } = show({ scope: 'all', cut: true, runs });
    expect(screen.getByText('Older events are not shown.')).toBeInTheDocument();
    expect(screen.getAllByText('The events of this version are not loaded.')).toHaveLength(1);
    expect(screen.getAllByText('cyoda-go has no events for this version.')).toHaveLength(1);
    rerender(<AuditPanel {...props({ cut: true })} />);
    expect(screen.queryByText('Older events are not shown.')).toBeNull();
  });

  it('says what cyoda-go does not keep, always', () => {
    const kept = 'cyoda-go does not keep the events of most failed attempts.';
    const { rerender } = show({ loading: true });
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ship/ })).toBeNull();
    expect(screen.getByText(kept)).toBeInTheDocument();
    const onRetry = vi.fn();
    rerender(<AuditPanel {...props({ failed: true, onRetry })} />);
    expect(screen.getByText(/The events could not be loaded\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
    expect(screen.getByText(kept)).toBeInTheDocument();
  });
});
