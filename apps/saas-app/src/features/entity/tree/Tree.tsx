import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import { theme } from 'antd';
import { useDarkTheme, useValueColours } from '../../../components/themeMode';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { editsOf, type TreeEditor } from '../edit/useDraft';
import { canPick, pickable, pickKey, pickOff as rowPickOff } from '../lib/conditions';
import { ancestorIds, type Row } from '../lib/rows';
import { isEachElement, nameWidth, ROW_HEIGHT } from './layout';
import { RowView } from './Row';
import { EDIT_CONTROLS } from './ValueEditor';
import './tree.css';

export interface TreeProps {
  rows: Row[];
  /** False when the model is not available: the tree then has no types column. */
  typed: boolean;
  selected?: string;
  /** How the other version of a comparison is named, e.g. 'version 5'. */
  otherVersion?: string;
  /** `pointer` when a row was chosen by click, `keyboard` when the active row moved by key. */
  onSelect(id: string, how: 'pointer' | 'keyboard'): void;
  /** A second click on the selected row: no field is selected then. Without it the click selects it again. */
  onDeselect?(): void;
  onToggle(id: string): void;
  onCopy(row: Row, what: 'value' | 'path'): void;
  onOpenAlone(row: Row): void;
  /** Search text: marked in names and values. */
  query?: string;
  /** While editing: the values have inputs, and Tab goes from one to the next. */
  editor?: TreeEditor;
  /** Selects the row and puts the focus in its input, or on the tree when it has none. A new object asks again. */
  focusRequest?: { id: string };
  /** The fields ticked to find entities, by `pickKey`. */
  picks?: ReadonlySet<string>;
  /** Ticks or unticks a row that `canPick`, by click or Space. Without it nothing can be ticked. */
  onPick?(row: Row): void;
  /** Why ticking is off for every row, as while editing: the boxes show, off, and keep their column. */
  pickOff?: string;
}

const NO_PICKS: ReadonlySet<string> = new Set();

const NARROWEST = 120;
const WIDEST = 1200;
/** One step of the name column by key or click. */
const STEP = 24;

/**
 * The fields of an entity as a tree with three columns: name, value, types.
 * Focus stays on the tree, one Tab stop; the arrow keys move the active row,
 * which `aria-activedescendant` names. Only the rows in view are drawn.
 * While editing, the inputs in the rows are Tab stops too, in the order of the rows.
 */
export function Tree(props: TreeProps) {
  const { rows, typed, selected, otherVersion, onSelect, onDeselect, onToggle, onCopy, onOpenAlone, query, editor, focusRequest, onPick, pickOff } = props;
  const picks = props.picks ?? NO_PICKS;
  const scrollRef = useRef<HTMLDivElement>(null);
  const domPrefix = useId();
  const domId = (index: number) => `${domPrefix}-row-${index}`;
  const style = useTreeColours();

  const indexOf = useMemo(() => new Map(rows.map((row, i) => [row.id, i])), [rows]);
  const selectedAt = selected === undefined ? -1 : (indexOf.get(selected) ?? -1);
  // The row the keys are on: the selected one, or when it is not shown, the nearest row above it that is.
  const current = useMemo(() => {
    if (selected === undefined || selectedAt >= 0) return selectedAt;
    const above = ancestorIds(selected).reverse().find((id) => indexOf.has(id));
    return above === undefined ? -1 : indexOf.get(above)!;
  }, [selected, selectedAt, indexOf]);

  // The active row is always drawn, so that aria-activedescendant names an element.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const list = defaultRangeExtractor(range);
      if (current >= 0 && !list.includes(current)) {
        list.push(current);
        list.sort((a, b) => a - b);
      }
      return list;
    },
    [current],
  );
  const getItemKey = useCallback((i: number) => rows[i]?.id ?? i, [rows]);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey,
    rangeExtractor,
    overscan: 10,
    // The line of parents covers the first row.
    scrollPaddingStart: ROW_HEIGHT,
  });

  useEffect(() => {
    if (current >= 0) virtualizer.scrollToIndex(current, { align: 'auto' });
  }, [current, virtualizer]);

  // The row whose input is to get the focus once it is drawn.
  const pendingFocus = useRef<string>();
  const [, askFocus] = useState(0);
  const focusRow = useCallback(
    (id: string) => {
      pendingFocus.current = id;
      // The selected row is always drawn: the next render has it.
      onSelect(id, 'keyboard');
      askFocus((n) => n + 1);
    },
    [onSelect],
  );
  useEffect(() => {
    if (focusRequest) focusRow(focusRequest.id);
  }, [focusRequest]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new request asks
  useEffect(() => {
    const id = pendingFocus.current;
    if (id === undefined) return;
    const index = indexOf.get(id);
    const element = index === undefined ? null : document.getElementById(domId(index));
    // Not drawn yet: the scroll that draws it renders again.
    if (index !== undefined && !element) return;
    pendingFocus.current = undefined;
    (element?.querySelector<HTMLElement>(EDIT_CONTROLS) ?? scrollRef.current)?.focus();
  });

  // The name column: computed from the depth until changed by drag, click or keys.
  const [dragged, setDragged] = useState<number>();
  const treeWidth = virtualizer.scrollRect?.width ?? 0;
  // Wider would not show (tree.css): half the tree, 40% beside the types when the tree is 441 to 720 px wide.
  const share = typed && treeWidth > 440 && treeWidth <= 720 ? 0.4 : 0.5;
  const widest = treeWidth > 0 ? Math.max(NARROWEST, Math.floor(treeWidth * share)) : WIDEST;
  const fit = (value: number) => Math.max(NARROWEST, Math.min(widest, value));
  const byDepth = useMemo(() => nameWidth(rows), [rows]);
  const width = fit(dragged ?? byDepth);
  const drag = useRef<{ x: number; width: number; moved: boolean }>();
  const onResizeStart = (event: PointerEvent<HTMLSpanElement>) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { x: event.clientX, width, moved: false };
  };
  const onResizeMove = (event: PointerEvent<HTMLSpanElement>) => {
    const start = drag.current;
    if (!start || event.clientX === start.x) return;
    start.moved = true;
    setDragged(fit(start.width + event.clientX - start.x));
  };
  const onResizeEnd = () => {
    if (drag.current?.moved) {
      // The click that ends a drag does not also step the width.
      setTimeout(() => (drag.current = undefined));
    } else {
      drag.current = undefined;
    }
  };
  // A click without dragging widens by one step; past the widest it starts at the narrowest.
  const onResizeClick = () => {
    if (drag.current?.moved) return;
    setDragged(width >= widest ? NARROWEST : fit(width + STEP));
  };
  const onResizeKey = (event: KeyboardEvent<HTMLSpanElement>) => {
    // Alt+← is the browser's Back.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowLeft') setDragged(fit(width - STEP));
    else if (event.key === 'ArrowRight') setDragged(fit(width + STEP));
    else if (event.key === 'Home') setDragged(undefined);
    else return;
    event.preventDefault();
  };

  const select = (index: number) => {
    const row = rows[index];
    if (row) onSelect(row.id, 'keyboard');
  };
  // Tab goes from input to input in the order of the rows, also to a row not drawn yet.
  const onEditorTab = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const element = target.closest<HTMLElement>('[role="treeitem"]');
    if (!editor || !element || !target.closest('.entity-tree__editor')) return;
    const controls = [...element.querySelectorAll<HTMLElement>(EDIT_CONTROLS)];
    const at = controls.indexOf(target);
    if (at < 0 || (event.shiftKey ? at > 0 : at < controls.length - 1)) return;
    const from = indexOf.get(element.dataset.id ?? '');
    if (from === undefined) return;
    const direction = event.shiftKey ? -1 : 1;
    for (let i = from + direction; i >= 0 && i < rows.length; i += direction) {
      if (!editsOf(rows[i], editor).value) continue;
      event.preventDefault();
      focusRow(rows[i].id);
      return;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      onEditorTab(event);
      return;
    }
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    const row = current >= 0 ? rows[current] : undefined;
    const container = row !== undefined && row.shape !== 'leaf' && !row.empty;
    switch (event.key) {
      case 'ArrowDown':
        select(current < 0 ? 0 : Math.min(current + 1, rows.length - 1));
        break;
      case 'ArrowUp':
        select(Math.max(current - 1, 0));
        break;
      case 'Home':
        select(0);
        break;
      case 'End':
        select(rows.length - 1);
        break;
      case 'ArrowRight':
        if (!row) select(0);
        else if (container && !row.open) onToggle(row.id);
        else if (container && rows[current + 1]?.parent === row.id) select(current + 1);
        break;
      case 'ArrowLeft':
        if (!row) select(0);
        else if (container && row.open) onToggle(row.id);
        else if (row.parent !== undefined && indexOf.has(row.parent)) select(indexOf.get(row.parent)!);
        break;
      case 'Enter':
        if (container) onToggle(row.id);
        break;
      // Ticks the row when it can be; never scrolls the page.
      case ' ':
        if (row && onPick && canPick(row)) onPick(row);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  // From a scroll offset on, the parents of the first row in view.
  const offset = virtualizer.scrollOffset ?? 0;
  const parents: Row[] = [];
  if (offset > 4 && rows.length > 0) {
    let up = rows[Math.min(rows.length - 1, Math.floor((offset + ROW_HEIGHT) / ROW_HEIGHT))].parent;
    while (up !== undefined && indexOf.has(up)) {
      const parent = rows[indexOf.get(up)!];
      parents.unshift(parent);
      up = parent.parent;
    }
  }
  const goTo = (id: string) => {
    onSelect(id, 'pointer');
    scrollRef.current?.focus({ preventScroll: true });
  };

  const label = otherVersion ?? 'the other version';

  return (
    <div
      className={`entity-tree${typed ? ' entity-tree--typed' : ''}${onPick || pickOff !== undefined ? ' entity-tree--picking' : ''}`}
      style={{ ...style, '--entity-tree-name': `${width}px` } as CSSProperties}
    >
      <div className="entity-tree__head">
        <span className="entity-tree__head-name">
          <span aria-hidden="true">Name</span>
          <span
            className="entity-tree__resize"
            role="separator"
            tabIndex={0}
            aria-label="Width of the name column"
            aria-orientation="vertical"
            aria-valuenow={width}
            aria-valuemin={NARROWEST}
            aria-valuemax={widest}
            title="Drag, click or use the arrow keys to change the width; double-click or Home resets it"
            onPointerDown={onResizeStart}
            onPointerMove={onResizeMove}
            onPointerUp={onResizeEnd}
            onPointerCancel={onResizeEnd}
            onClick={onResizeClick}
            onDoubleClick={() => setDragged(undefined)}
            onKeyDown={onResizeKey}
          />
        </span>
        <span aria-hidden="true">Value</span>
        {typed && <span aria-hidden="true">Types</span>}
      </div>
      <div className="entity-tree__body">
        {parents.length > 0 && (
          <div className="entity-tree__parents" role="group" aria-label="Parents of the first row">
            {parents.map((parent, i) => (
              <span key={parent.id} className="entity-tree__parent">
                {i > 0 && <span aria-hidden="true">›</span>}
                <button
                  type="button"
                  tabIndex={-1}
                  title={parent.id}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => goTo(parent.id)}
                >
                  {isEachElement(parent) ? '*' : String(parent.name)}
                </button>
              </span>
            ))}
          </div>
        )}
        <div
          ref={scrollRef}
          className="entity-tree__scroll"
          role="tree"
          aria-label="Fields of the entity"
          tabIndex={0}
          aria-activedescendant={current >= 0 ? domId(current) : undefined}
          onKeyDown={onKeyDown}
        >
          <div role="none" className="entity-tree__rows" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index];
              // A box for every row that could be ticked; off, with the reason, where it cannot be now.
              const box = (onPick !== undefined || pickOff !== undefined) && pickable(row);
              const off = box ? (pickOff ?? rowPickOff(row)) : undefined;
              return (
                <RowView
                  key={row.id}
                  row={row}
                  domId={domId(item.index)}
                  top={item.start}
                  selected={item.index === selectedAt}
                  active={item.index === current}
                  typed={typed}
                  otherVersion={label}
                  query={query}
                  onSelect={onSelect}
                  onDeselect={onDeselect}
                  onToggle={onToggle}
                  onCopy={onCopy}
                  onOpenAlone={onOpenAlone}
                  editor={editor}
                  picked={box ? picks.has(pickKey(row.path)) : undefined}
                  pickOff={off}
                  onPick={box && off === undefined ? onPick : undefined}
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The theme's colours for the tree, as CSS variables, readable in light and dark. */
function useTreeColours(): Record<string, string> {
  const { token } = theme.useToken();
  const values = useValueColours();
  const dark = useDarkTheme();
  return {
    '--entity-tree-bg': `var(--refine-bg-elevated, ${token.colorBgContainer})`,
    '--entity-tree-text': token.colorText,
    '--entity-tree-sub': token.colorTextSecondary,
    '--entity-tree-line': token.colorBorderSecondary,
    '--entity-tree-handle': token.colorBorder,
    '--entity-tree-accent': token.colorPrimary,
    '--entity-tree-focus': token.colorText,
    '--entity-tree-hover': token.controlItemBgHover,
    '--entity-tree-selected': token.controlItemBgActive,
    '--entity-tree-changed': token.colorWarningBg,
    // Success is the brand teal here, as the selection is: green tells an addition apart.
    '--entity-tree-added': token.green1,
    '--entity-tree-removed': token.colorErrorBg,
    '--entity-tree-number': values.number,
    '--entity-tree-boolean': values.boolean,
    '--entity-tree-mono': token.fontFamilyCode,
    '--entity-tree-font': token.fontFamily,
    // The 3rd shade is light in the light theme and dark in the dark one: the text keeps its colour.
    '--entity-tree-mark': token.yellow3,
    '--entity-tree-mark-line': token.colorWarningBorder,
    // As the value colours: the 7th shade on light rows, the 9th on dark ones.
    '--entity-tree-problem': dark ? token.red9 : token.red7,
  };
}
