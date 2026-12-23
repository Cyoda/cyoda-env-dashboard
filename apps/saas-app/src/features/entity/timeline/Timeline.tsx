import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { Button, Input, Segmented, theme } from 'antd';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { inDialog, inHiddenTab, inTextField } from '../lib/keys';
import { versionLabel, type Mark, type Version } from '../lib/versions';
import { clockText, dayHeading, dayKey, fitsLine, LINE_ENTRY, matchesFilter, utcText, whenText, zoneName, type TimeOptions } from './format';
import './timeline.css';

export type TimelineLayout = 'line' | 'list';

export interface TimelineProps {
  /** Oldest first, without the deletion. */
  versions: Version[];
  /** Transaction id of the version shown. */
  shown?: string;
  /** By transaction id; only while a field is selected. A version not in it is not compared yet. */
  marks?: ReadonlyMap<string, Mark>;
  /** The deletion, when the entity was deleted: the last entry, which cannot be opened. */
  deleted?: Version;
  /** What could not be loaded: the versions themselves, or only their states and transitions. */
  failed?: 'versions' | 'audit';
  onRetry(): void;
  onOpen(transactionId: string): void;
  /** The workflow events of the shown version; without it there is no button. */
  onOpenEvents?(): void;
  /** The person's pick; none: by the width. */
  layout?: TimelineLayout;
  onLayout(layout: TimelineLayout): void;
  /** The zone to write times in; none for the browser's. For tests. */
  time?: TimeOptions;
}

const BROWSER_TIME: TimeOptions = {};

const MARK_TEXT: Record<Mark, string> = {
  changed: 'changed this field',
  same: 'did not change it',
  unknown: 'not compared yet',
};
const MARKS: Mark[] = ['changed', 'same', 'unknown'];

const ENTRY_HEIGHT = 48;
const DAY_HEIGHT = 30;

interface Entry {
  key: string;
  version: Version;
  /** The transaction id when it can be opened. */
  opens?: string;
}
type Item = { kind: 'day'; key: string; label: string } | { kind: 'entry'; key: string; entry: Entry };

const DELETED_KEY = 'deleted';
const keyOf = (v: Version) => v.transactionId ?? `version-${v.number}`;

function nameOf(entry: Entry, mark: Mark | undefined, time: TimeOptions): string {
  const v = entry.version;
  const when = whenText(v.time, time);
  const parts =
    entry.key === DELETED_KEY
      ? ['Deleted', when, v.person]
      : [`Version ${v.number}`, versionLabel(v), v.state, when, v.person];
  if (mark) parts.push(MARK_TEXT[mark]);
  return parts.filter((p) => p !== undefined && p !== '').join(', ');
}

function titleOf(entry: Entry): string {
  const v = entry.version;
  const by = v.person ? `, ${v.person}` : '';
  return entry.key === DELETED_KEY ? `Deleted, ${utcText(v.time)}${by}` : `Version ${v.number}, ${utcText(v.time)}${by}`;
}

/**
 * The versions of the entity: a line while they fit at 104 px each, else a
 * list grouped by day with a filter. One Tab stop: the arrow keys move inside,
 * Enter opens. `[` and `]` open the previous and next version from anywhere
 * on the page, except in a text field or a dialog. Only the entries in view are drawn.
 */
export function Timeline(props: TimelineProps) {
  const { versions, shown, marks, deleted, failed, onRetry, onOpen, onOpenEvents, onLayout } = props;
  const time = props.time ?? BROWSER_TIME;
  const { token } = theme.useToken();
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const domPrefix = useId();

  // The width, kept while the timeline is not shown (a hidden tab has none).
  // Measured from the moment the timeline is drawn: it is not while there is nothing to show.
  const drawn = versions.length > 0 || deleted !== undefined || failed;
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const measure = () => {
      if (root.clientWidth > 0) setWidth(root.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [drawn]);

  const entries = useMemo<Entry[]>(() => {
    const list: Entry[] = versions.map((v) => ({ key: keyOf(v), version: v, opens: v.transactionId }));
    if (deleted) list.push({ key: DELETED_KEY, version: deleted });
    return list;
  }, [versions, deleted]);

  const fits = width === undefined || fitsLine(width, entries.length);
  const layout = props.layout ?? (fits ? 'line' : 'list');
  const list = layout === 'list';
  const lineSize = fits && width !== undefined && entries.length > 0 ? Math.max(LINE_ENTRY, Math.floor(width / entries.length)) : LINE_ENTRY;

  const [filter, setFilter] = useState('');
  const items = useMemo<Item[]>(() => {
    if (!list) return entries.map((entry) => ({ kind: 'entry', key: entry.key, entry }));
    const out: Item[] = [];
    let day = '';
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      if (!matchesFilter(entry.version, filter, time)) continue;
      const key = dayKey(entry.version.time, time);
      if (key !== day) {
        day = key;
        out.push({ kind: 'day', key: `day-${key}`, label: dayHeading(entry.version.time, time) });
      }
      out.push({ kind: 'entry', key: entry.key, entry });
    }
    return out;
  }, [list, entries, filter, time]);

  // The entry the arrow keys are on; the version shown until they move.
  const shownKey = useMemo(() => entries.find((e) => e.opens !== undefined && e.opens === shown)?.key, [entries, shown]);
  const [cursor, setCursor] = useState<string>();
  useEffect(() => setCursor(undefined), [shown]);
  const activeKey = cursor ?? shownKey;
  const options = useMemo(() => items.flatMap((item, i) => (item.kind === 'entry' ? [i] : [])), [items]);
  const active = items.findIndex((item) => item.kind === 'entry' && item.key === activeKey);

  // The active entry is always drawn, so that aria-activedescendant names an element.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const drawn = defaultRangeExtractor(range);
      if (active >= 0 && !drawn.includes(active)) {
        drawn.push(active);
        drawn.sort((a, b) => a - b);
      }
      return drawn;
    },
    [active],
  );
  const virtualizer = useVirtualizer({
    horizontal: !list,
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (!list ? lineSize : items[i]?.kind === 'day' ? DAY_HEIGHT : ENTRY_HEIGHT),
    getItemKey: (i) => items[i]?.key ?? i,
    rangeExtractor,
    overscan: 8,
  });
  useEffect(() => virtualizer.measure(), [list, lineSize, items, virtualizer]);
  useEffect(() => {
    if (active >= 0) virtualizer.scrollToIndex(active, { align: 'auto' });
  }, [active, list, virtualizer]);

  // The versions before and after the one shown that can be opened.
  const at = versions.findIndex((v) => v.transactionId !== undefined && v.transactionId === shown);
  const previous = at < 0 ? undefined : versions.slice(0, at).reverse().find((v) => v.transactionId !== undefined);
  const next = at < 0 ? undefined : versions.slice(at + 1).find((v) => v.transactionId !== undefined);

  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.key !== '[' && event.key !== ']') || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (inTextField(event.target) || inDialog(event.target) || inHiddenTab(rootRef.current)) return;
      const to = event.key === '[' ? previous : next;
      if (to?.transactionId === undefined) return;
      event.preventDefault();
      openRef.current(to.transactionId);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [previous, next]);

  const moveTo = (index: number | undefined) => {
    const item = index === undefined ? undefined : items[index];
    if (item?.kind === 'entry') setCursor(item.key);
  };
  const open = (entry: Entry) => {
    setCursor(entry.key);
    if (entry.opens !== undefined) onOpen(entry.opens);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    const place = options.indexOf(active);
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        moveTo(options[place < 0 ? 0 : Math.max(place - 1, 0)]);
        break;
      case 'ArrowRight':
      case 'ArrowDown':
        moveTo(options[place < 0 ? 0 : Math.min(place + 1, options.length - 1)]);
        break;
      case 'Home':
        moveTo(options[0]);
        break;
      case 'End':
        moveTo(options[options.length - 1]);
        break;
      case 'Enter':
      case ' ': {
        const item = items[active];
        if (item?.kind === 'entry') open(item.entry);
        break;
      }
      default:
        return;
    }
    event.preventDefault();
  };

  const colours = {
    '--entity-timeline-line': token.colorBorderSecondary,
    '--entity-timeline-sub': token.colorTextSecondary,
    '--entity-timeline-ring': token.colorTextSecondary,
    '--entity-timeline-bg': token.colorBgContainer,
    '--entity-timeline-accent': token.colorPrimary,
    '--entity-timeline-edge': token.colorText,
    '--entity-timeline-selected': token.controlItemBgActive,
    '--entity-timeline-hover': token.controlItemBgHover,
    '--entity-timeline-gone': token.colorError,
    '--entity-timeline-focus': token.colorText,
    '--entity-timeline-radius': `${token.borderRadius}px`,
  } as CSSProperties;

  if (!drawn) return null;

  const zone = time.timeZone ?? zoneName();
  // A step that goes nowhere looks off and stays focusable.
  const off: CSSProperties = { color: token.colorTextDisabled, background: token.colorBgContainerDisabled, cursor: 'not-allowed' };
  const domId = (index: number) => `${domPrefix}-version-${index}`;
  const shownVersion = at < 0 ? undefined : versions[at];

  return (
    <section ref={rootRef} className="entity-timeline" style={colours} aria-label="Timeline">
      <div className="entity-timeline__head">
        <span className="entity-timeline__step">
          {/* aria-disabled, not disabled: a disabled button would drop the focus to the page. */}
          <Button
            size="small"
            aria-label="Previous version"
            title="Previous version ( [ )"
            aria-disabled={previous === undefined || undefined}
            style={previous === undefined ? off : undefined}
            onClick={() => previous?.transactionId !== undefined && onOpen(previous.transactionId)}
          >
            ‹
          </Button>
          {shownVersion && <b>{`Version ${shownVersion.number} of ${versions.length}`}</b>}
          <Button
            size="small"
            aria-label="Next version"
            title="Next version ( ] )"
            aria-disabled={next === undefined || undefined}
            style={next === undefined ? off : undefined}
            onClick={() => next?.transactionId !== undefined && onOpen(next.transactionId)}
          >
            ›
          </Button>
        </span>
        <span className="entity-timeline__sub">{zone ? `Times in ${zone}` : 'Times in your time zone'}</span>
        {onOpenEvents && (
          <Button size="small" type="link" onClick={onOpenEvents}>
            Workflow events
          </Button>
        )}
        <span className="entity-timeline__end">
          {marks && (
            <ul className="entity-timeline__legend" aria-label="What the marks say">
              {MARKS.map((mark) => (
                <li key={mark}>
                  <span className={`entity-timeline__dot entity-timeline__dot--${mark}`} aria-hidden="true" />
                  {MARK_TEXT[mark]}
                </li>
              ))}
            </ul>
          )}
          <Segmented
            size="small"
            aria-label="Show the versions as"
            value={layout}
            onChange={(value) => onLayout(value as TimelineLayout)}
            options={[
              { label: 'Line', value: 'line' },
              { label: 'List', value: 'list' },
            ]}
          />
        </span>
      </div>
      {failed && (
        <div className="entity-timeline__failed" role="alert">
          {failed === 'audit'
            ? 'The states and transitions of the versions could not be loaded.'
            : 'The versions could not be loaded.'}{' '}
          <Button size="small" onClick={onRetry}>
            Try again
          </Button>
        </div>
      )}
      {list && (
        <Input
          type="search"
          size="small"
          className="entity-timeline__filter"
          aria-label="Filter by person, transition, state or date"
          placeholder="Filter by person, transition, state or date"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <div
        ref={scrollRef}
        className={`entity-timeline__scroll entity-timeline__scroll--${layout}`}
        role="listbox"
        aria-label="Versions"
        aria-orientation={list ? 'vertical' : 'horizontal'}
        // No Tab stop while it has no entry to move to.
        tabIndex={options.length > 0 ? 0 : undefined}
        aria-activedescendant={active >= 0 ? domId(active) : undefined}
        onKeyDown={onKeyDown}
      >
        <div
          role="none"
          className="entity-timeline__items"
          style={list ? { height: virtualizer.getTotalSize() } : { width: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map((virtual) => {
            const item = items[virtual.index];
            const place: CSSProperties = list
              ? { top: virtual.start, height: virtual.size }
              : { left: virtual.start, width: virtual.size };
            if (item.kind === 'day') {
              return (
                <div key={item.key} className="entity-timeline__day" style={place} aria-hidden="true" data-testid="day">
                  {item.label}
                </div>
              );
            }
            const { entry } = item;
            const gone = entry.key === DELETED_KEY;
            const mark = marks && !gone ? (entry.opens !== undefined ? marks.get(entry.opens) : undefined) ?? 'unknown' : undefined;
            const v = entry.version;
            const classes = [
              'entity-timeline__entry',
              virtual.index === 0 && 'entity-timeline__entry--first',
              virtual.index === items.length - 1 && 'entity-timeline__entry--last',
              entry.key === shownKey && 'entity-timeline__entry--shown',
              virtual.index === active && 'entity-timeline__entry--active',
              entry.opens === undefined && 'entity-timeline__entry--closed',
            ]
              .filter(Boolean)
              .join(' ');
            const dot = (
              <span
                className={`entity-timeline__dot${gone ? ' entity-timeline__dot--deleted' : mark ? ` entity-timeline__dot--${mark}` : ''}`}
                data-mark={mark}
                aria-hidden="true"
              />
            );
            const name = gone ? 'Deleted' : `${v.number} ${versionLabel(v)}`;
            return (
              <div
                key={item.key}
                id={domId(virtual.index)}
                role="option"
                aria-selected={entry.key === shownKey}
                aria-disabled={entry.opens === undefined ? true : undefined}
                aria-label={nameOf(entry, mark, time)}
                title={titleOf(entry)}
                className={classes}
                style={place}
                onClick={() => open(entry)}
              >
                {dot}
                {list ? (
                  <>
                    <span className="entity-timeline__head-line">
                      <span className="entity-timeline__name">{name}</span>
                      {v.state !== undefined && <span className="entity-timeline__sub"> {v.state}</span>}
                    </span>
                    <span className="entity-timeline__sub">
                      {clockText(v.time, time)}
                      {v.person !== undefined && ` · ${v.person}`}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="entity-timeline__name">{name}</span>
                    {v.state !== undefined && <span className="entity-timeline__sub">{v.state}</span>}
                    <span className="entity-timeline__sub">{whenText(v.time, time)}</span>
                    {v.person !== undefined && <span className="entity-timeline__sub">{v.person}</span>}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {list && items.length === 0 && <p className="entity-timeline__none">No version matches.</p>}
    </section>
  );
}
