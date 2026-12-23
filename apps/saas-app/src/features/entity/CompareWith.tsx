import { useId, useMemo } from 'react';
import { Button, Select } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import { versionLabel, type Version } from './lib/versions';
import { whenText } from './timeline/format';
import { usePressed } from './usePressed';

export interface CompareWithProps {
  /** Comparing, in the tree. Otherwise only the live region stays, empty, so the first count is announced. */
  active: boolean;
  /** Every version, oldest first. The shown one and a deletion are not offered. */
  versions: Version[];
  /** Transaction id of the version shown. */
  shown?: string;
  /** The version compared with. */
  other?: Version;
  onChoose(transactionId: string): void;
  /** The other version is loading, could not be loaded, or is compared. */
  state: 'loading' | 'failed' | 'ready';
  onRetry(): void;
  /** The current change, from 0, or -1 before stepping. */
  at: number;
  count: number;
  onStep(direction: 1 | -1): void;
  only: boolean;
  onOnly(): void;
}

/** "version 4, SEND, 3 Dec 10:00, ada". */
function choiceText(v: Version): string {
  return [`version ${v.number}`, versionLabel(v), whenText(v.time), v.person].filter(Boolean).join(', ');
}

function countText(at: number, count: number): string {
  const changes = count === 1 ? 'change' : 'changes';
  if (count === 0) return 'No differences';
  if (at >= 0 && at < count) return `${at + 1} of ${count} ${changes}`;
  return `${count} ${changes}`;
}

/** The second line while comparing: which version, how many changes, the arrows and Only changes. */
export function CompareWith(props: CompareWithProps) {
  const { active, versions, shown, other, state, at, count, onStep, only } = props;
  const selectId = useId();
  const pressed = usePressed();
  const options = useMemo(
    () =>
      versions
        .filter((v) => v.kind !== 'deleted' && v.transactionId !== undefined && v.transactionId !== shown)
        .reverse()
        .map((v) => ({ value: v.transactionId!, label: choiceText(v) })),
    [versions, shown],
  );

  const ready = active && state === 'ready';
  // The live region is the same element while idle and active: the first count is announced.
  return (
    <div
      className={`entity-page__line${active ? '' : ' entity-page__line--idle'}`}
      role={active ? 'group' : undefined}
      aria-label={active ? 'Comparison' : undefined}
    >
      {active && (
        <>
          <label htmlFor={selectId}>Compare with</label>
          <Select
            id={selectId}
            size="small"
            value={other?.transactionId}
            options={options}
            onChange={(value: string) => props.onChoose(value)}
            popupMatchSelectWidth={false}
            style={{ minWidth: 260 }}
          />
        </>
      )}
      <span aria-live="polite" className={ready ? 'entity-page__count' : undefined}>
        {active && state === 'loading' && 'Comparing…'}
        {active && state === 'failed' && `Version ${other?.number ?? ''} could not be loaded.`}
        {ready && countText(at, count)}
      </span>
      {active && state === 'failed' && (
        <Button size="small" onClick={props.onRetry}>
          Try again
        </Button>
      )}
      {ready && count > 0 && (
        <>
          <Button size="small" aria-label="Previous change" title="Previous change" icon={<ArrowUpOutlined />} onClick={() => onStep(-1)} />
          <Button size="small" aria-label="Next change" title="Next change" icon={<ArrowDownOutlined />} onClick={() => onStep(1)} />
          <Button size="small" aria-pressed={only} style={pressed(only)} onClick={props.onOnly}>
            Only changes
          </Button>
        </>
      )}
    </div>
  );
}
