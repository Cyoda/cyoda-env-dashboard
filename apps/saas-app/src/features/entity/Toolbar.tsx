import { useEffect, useId, useRef, type KeyboardEvent, type RefObject } from 'react';
import { Button, Input, Segmented, type InputRef } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import type { Path } from './lib/path';
import { formatPath } from './lib/path';
import { OffButton } from './OffButton';
import { usePressed } from './usePressed';

export interface ToolbarProps {
  searchRef: RefObject<InputRef>;
  query: string;
  onQuery(query: string): void;
  onStep(direction: 1 | -1): void;
  view: 'tree' | 'json';
  onView(view: 'tree' | 'json'): void;
  showUnset: boolean;
  /** Show unset fields cannot be turned on, e.g. while the model loads. */
  unsetOff: boolean;
  /** Why it cannot, when that is known. */
  unsetReason?: string;
  onShowUnset(): void;
  /** Comparing with another version. */
  comparing: boolean;
  /** Compare cannot be turned on, e.g. with one version only. */
  compareOff: boolean;
  /** Why it cannot, when that is known. */
  compareReason?: string;
  onCompare(): void;
  onExpandAll(): void;
  onCollapseAll(): void;
  onCopyJson(): void;
  /** Search cannot be used here; the reason is its placeholder. */
  searchOff?: string;
  /** A view cannot be entered, with the reason as its title. */
  viewOff?: Partial<Record<'tree' | 'json', string>>;
}

/** Search; Show unset fields, Compare, Expand all, Collapse all; on the right Copy JSON and Tree | JSON. */
export function Toolbar(props: ToolbarProps) {
  const { searchRef, query, onQuery, onStep, view, onView, showUnset, unsetOff, unsetReason } = props;
  const tree = view === 'tree';
  const group = useRef<HTMLSpanElement>(null);
  const reasonId = useId();
  const refused = props.viewOff?.tree ?? props.viewOff?.json;
  // The refused view stays operable: it says aria-disabled and carries the reason, and pressing it explains.
  useEffect(() => {
    group.current?.querySelectorAll<HTMLInputElement>('input[type="radio"]').forEach((radio, i) => {
      const reason = props.viewOff?.[i === 0 ? 'tree' : 'json'];
      if (reason !== undefined) {
        radio.setAttribute('aria-disabled', 'true');
        radio.setAttribute('aria-describedby', `${reasonId}-${i}`);
      } else {
        radio.removeAttribute('aria-disabled');
        radio.removeAttribute('aria-describedby');
      }
    });
  }, [props.viewOff, reasonId, view]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      onStep(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape' && query !== '') {
      event.preventDefault();
      event.stopPropagation();
      onQuery('');
    }
  };

  return (
    <div className="entity-page__bar">
      <Input
        ref={searchRef}
        type="search"
        className="entity-page__search"
        aria-label="Search names, values and paths"
        placeholder={props.searchOff ?? 'Search names, values and paths  ( / )'}
        disabled={props.searchOff !== undefined}
        title={props.searchOff}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {/* With text in the box the placeholder is hidden: the reason is said next to it. */}
      {props.searchOff !== undefined && query !== '' && <span className="entity-page__sub">{props.searchOff}</span>}
      {tree && (
        <>
          <OffButton label="Show unset fields" on={showUnset} off={unsetOff} reason={unsetReason} onClick={props.onShowUnset} />
          <OffButton
            label="Compare"
            on={props.comparing}
            off={props.compareOff}
            reason={props.compareReason}
            onClick={props.onCompare}
          />
          <Button onClick={props.onExpandAll}>Expand all</Button>
          <Button onClick={props.onCollapseAll}>Collapse all</Button>
        </>
      )}
      <span className="entity-page__end" ref={group}>
        <Button onClick={props.onCopyJson}>Copy JSON</Button>
        <Segmented
          aria-label="View"
          value={view}
          onChange={(value) => onView(value as 'tree' | 'json')}
          options={[
            // The reason as the title too, for a mouse.
            { label: 'Tree', value: 'tree', title: props.viewOff?.tree ?? 'Tree' },
            { label: 'JSON', value: 'json', title: props.viewOff?.json ?? 'JSON' },
          ]}
        />
        {refused !== undefined && (
          <>
            <span id={`${reasonId}-0`} hidden>
              {props.viewOff?.tree}
            </span>
            <span id={`${reasonId}-1`} hidden>
              {props.viewOff?.json}
            </span>
          </>
        )}
      </span>
    </div>
  );
}

export interface SearchLineProps {
  /** False while there is no search: only the live region stays, empty, so the first count is announced. */
  active: boolean;
  /** The current match, from 0, or -1 before stepping. */
  hit: number;
  count: number;
  onStep(direction: 1 | -1): void;
  /** Only matches is offered (in the tree). */
  offerOnly: boolean;
  only: boolean;
  onOnly(): void;
  /** Matches in unset fields that are not shown. */
  unset: number;
  onUnset(): void;
  /** Matches outside the part open alone. */
  outside: number;
  onOutside(): void;
}

function countText(hit: number, count: number): string {
  if (count === 0) return 'No matches';
  if (hit >= 0 && hit < count) return `${hit + 1} of ${count}`;
  return `${count} ${count === 1 ? 'match' : 'matches'}`;
}

/** The second line while searching: where the search is, the arrows, and what more there is. */
export function SearchLine(props: SearchLineProps) {
  const { active, hit, count, onStep, offerOnly, only, unset, outside } = props;
  const pressed = usePressed();
  if (!active) {
    return (
      <div className="entity-page__line entity-page__line--idle">
        <span aria-live="polite" />
      </div>
    );
  }
  return (
    <div className="entity-page__line" role="group" aria-label="Search results">
      <span aria-live="polite">{countText(hit, count)}</span>
      <Button
        size="small"
        aria-label="Previous match"
        title="Previous match (Shift+Enter)"
        icon={<ArrowUpOutlined />}
        onClick={() => onStep(-1)}
      />
      <Button size="small" aria-label="Next match" title="Next match (Enter)" icon={<ArrowDownOutlined />} onClick={() => onStep(1)} />
      {offerOnly && (
        <Button size="small" aria-pressed={only} style={pressed(only)} onClick={props.onOnly}>
          Only matches
        </Button>
      )}
      {unset > 0 && (
        <Button size="small" type="link" onClick={props.onUnset}>
          {`${unset} more in unset fields`}
        </Button>
      )}
      {outside > 0 && (
        <Button size="small" type="link" onClick={props.onOutside}>
          {`${outside} more outside this part`}
        </Button>
      )}
    </div>
  );
}

export interface EditLineProps {
  /** Editing in the tree. Otherwise only the live region stays, empty, so the first count is announced. */
  active: boolean;
  /** The current change, from 0, or -1 before stepping. */
  at: number;
  count: number;
  onStep(direction: 1 | -1): void;
  only: boolean;
  onOnly(): void;
}

function changesText(at: number, count: number): string {
  if (count === 0) return 'No changes yet';
  const changes = count === 1 ? 'change' : 'changes';
  if (at >= 0 && at < count) return `${at + 1} of ${count} ${changes}`;
  return `${count} ${changes}`;
}

/** The second line while editing: how many changes, the arrows to step through them, and Only changes. */
export function EditLine({ active, at, count, onStep, only, onOnly }: EditLineProps) {
  const pressed = usePressed();
  return (
    <div
      className={`entity-page__line${active ? '' : ' entity-page__line--idle'}`}
      role={active ? 'group' : undefined}
      aria-label={active ? 'Your changes' : undefined}
    >
      <span aria-live="polite" className={active ? 'entity-page__count' : undefined}>
        {active && changesText(at, count)}
      </span>
      {active && count > 0 && (
        <>
          <Button size="small" aria-label="Previous change" title="Previous change" icon={<ArrowUpOutlined />} onClick={() => onStep(-1)} />
          <Button size="small" aria-label="Next change" title="Next change" icon={<ArrowDownOutlined />} onClick={() => onStep(1)} />
          <Button size="small" aria-pressed={only} style={pressed(only)} onClick={onOnly}>
            Only changes
          </Button>
        </>
      )}
    </div>
  );
}

export interface PathBackProps {
  root: Path;
  /** Opens a level; the empty path shows the whole entity. */
  onOpen(path: Path): void;
}

/** The way back from a part open alone: `$` › legs › 0, each opening its level. */
export function PathBack({ root, onOpen }: PathBackProps) {
  const steps: { label: string; path: Path }[] = [{ label: '$', path: [] }];
  root.forEach((step, i) => steps.push({ label: String(step), path: root.slice(0, i + 1) }));
  return (
    <nav className="entity-page__path" aria-label="Part shown">
      <span className="entity-page__sub">Showing only</span>
      {steps.map((step, i) => (
        <span key={formatPath(step.path)} className="entity-page__step">
          {i > 0 && <span aria-hidden="true">›</span>}
          <Button
            size="small"
            type="text"
            title={formatPath(step.path)}
            aria-current={i === steps.length - 1 ? 'location' : undefined}
            onClick={() => onOpen(step.path)}
          >
            {step.label}
          </Button>
        </span>
      ))}
    </nav>
  );
}
