import { memo } from 'react';
import type { FocusEvent, MouseEvent } from 'react';
import { Button, Checkbox } from 'antd';
import { CaretDownOutlined, CaretRightOutlined } from '@ant-design/icons';
import { editsOf, type TreeEditor } from '../edit/useDraft';
import { typesLabel } from '../../../api/schema/model';
import { FIND_HINT, FIND_ON_HINT } from '../lib/conditions';
import type { Row } from '../lib/rows';
import { indentOf, isEachElement } from './layout';
import type { TreeProps } from './Tree';
import { Marked, ValueCell } from './ValueCell';
import { ValueEditor } from './ValueEditor';

interface RowViewProps extends Pick<TreeProps, 'onSelect' | 'onDeselect' | 'onToggle' | 'onCopy' | 'onOpenAlone'> {
  row: Row;
  domId: string;
  /** Pixels from the top of the tree. */
  top: number;
  selected: boolean;
  /** The row the arrow keys are on: the selected one, or the nearest shown row above it. */
  active: boolean;
  typed: boolean;
  otherVersion: string;
  query?: string;
  /** While editing. */
  editor?: TreeEditor;
  /** Whether the row is ticked to find entities; undefined when it has no box. */
  picked?: boolean;
  /** Why its box is off. */
  pickOff?: string;
  /** Without it the box is off. */
  onPick?(row: Row): void;
}

/**
 * One row of the tree: name, value, types, and on hover Copy, Path and Open alone.
 * While editing the value has its editor, a change says what it was, and the
 * row offers Undo, Set to null and Remove field where they apply.
 */
export const RowView = memo(function RowView({
  row,
  domId,
  top,
  selected,
  active,
  typed,
  otherVersion,
  query,
  onSelect,
  onDeselect,
  onToggle,
  onCopy,
  onOpenAlone,
  editor,
  picked,
  pickOff,
  onPick,
}: RowViewProps) {
  // An empty object or list opens to nothing: no twisty.
  const container = row.shape !== 'leaf' && !row.empty;
  const each = isEachElement(row);
  // Actions act on a value of the shown version.
  const actions = row.set && row.change !== 'removed';
  const classes = ['entity-tree__row'];
  if (row.change) classes.push(`entity-tree__row--${row.change}`);
  if (!row.set) classes.push('entity-tree__row--unset');
  if (selected) classes.push('entity-tree__row--selected');
  if (active) classes.push('entity-tree__row--active');

  // An action keeps the focus on the tree and does not select the row.
  const act = (event: MouseEvent, run: () => void) => {
    event.stopPropagation();
    run();
  };
  const keepFocus = (event: MouseEvent) => event.preventDefault();

  const edits = editor ? editsOf(row, editor) : undefined;
  const problem = edits?.value ? editor!.inputOf(row).problem : undefined;
  const problemId = `${domId}-problem`;
  // A first click selects the row. A second plain click deselects it; not the second click of a double-click,
  // a click in its input, which is for editing, nor one on the name of an object or list, which opens or closes it.
  const onClick = (event: MouseEvent) => {
    if (!selected) {
      onSelect(row.id, 'pointer');
      return;
    }
    const target = event.target as Element;
    const toggles = container && target.closest('.entity-tree__name') !== null;
    if (onDeselect && event.detail <= 1 && !toggles && !target.closest('.entity-tree__editor')) onDeselect();
  };
  // An input that takes the focus makes its row the selected one, so that the side panel shows it.
  const onFocus = (event: FocusEvent) => {
    if (!selected && (event.target as Element).closest('.entity-tree__editor')) onSelect(row.id, 'keyboard');
  };

  return (
    <div
      role="treeitem"
      id={domId}
      data-id={row.id}
      aria-level={row.depth + 1}
      aria-expanded={container ? row.open : undefined}
      aria-selected={selected}
      aria-posinset={row.position}
      aria-setsize={row.siblings}
      aria-checked={onPick ? picked : undefined}
      className={classes.join(' ')}
      style={{ transform: `translateY(${top}px)` }}
      onClick={onClick}
      onFocus={editor ? onFocus : undefined}
    >
      {picked !== undefined && (
        // For the mouse: the tree tells screen readers with aria-checked, and Space ticks.
        <span
          className="entity-tree__pick"
          aria-hidden="true"
          title={pickOff ?? (picked ? FIND_ON_HINT : FIND_HINT)}
          onMouseDown={keepFocus}
          onClick={(e) => e.stopPropagation()}
        >
          <Checkbox
            tabIndex={-1}
            checked={picked}
            disabled={onPick === undefined}
            aria-label={`Use ${row.id} to find entities`}
            onChange={() => onPick?.(row)}
          />
        </span>
      )}
      <span
        className="entity-tree__name"
        data-testid="name"
        style={{ paddingLeft: `${indentOf(row.depth)}px` }}
        title={row.change === 'removed' ? undefined : row.id}
        onClick={container ? () => onToggle(row.id) : undefined}
      >
        <span className="entity-tree__twisty" aria-hidden="true">
          {container && (row.open ? <CaretDownOutlined /> : <CaretRightOutlined />)}
        </span>
        {each ? (
          <span className="entity-tree__unset">each element</span>
        ) : typeof row.name === 'number' ? (
          <span className="entity-tree__index">{row.name}</span>
        ) : (
          <span className="entity-tree__field">
            <Marked text={row.name} query={query} />
          </span>
        )}
      </span>
      <ValueCell
        row={row}
        otherVersion={otherVersion}
        query={query}
        editing={editor !== undefined}
        control={edits?.value ? <ValueEditor row={row} editor={editor!} problemId={problemId} /> : undefined}
        onUndo={edits?.undo ? () => editor!.undo(row) : undefined}
      />
      {problem !== undefined ? (
        <span className="entity-tree__types entity-tree__problem" id={problemId} title={problem}>
          {problem}
        </span>
      ) : typed && (
        <span className="entity-tree__types" data-testid="types" title={row.node ? typesLabel(row.node) : undefined}>
          {row.node ? typesLabel(row.node) : 'not in the model'}
        </span>
      )}
      {(actions || edits?.setNull || edits?.remove) && (
        <span className="entity-tree__actions">
          {actions && (
            <>
              <Button size="small" tabIndex={-1} onMouseDown={keepFocus} onClick={(e) => act(e, () => onCopy(row, 'value'))}>
                Copy
              </Button>
              <Button size="small" tabIndex={-1} onMouseDown={keepFocus} onClick={(e) => act(e, () => onCopy(row, 'path'))}>
                Path
              </Button>
            </>
          )}
          {actions && container && (
            <Button size="small" tabIndex={-1} onMouseDown={keepFocus} onClick={(e) => act(e, () => onOpenAlone(row))}>
              Open alone
            </Button>
          )}
          {edits?.setNull && (
            <Button size="small" tabIndex={-1} onMouseDown={keepFocus} onClick={(e) => act(e, () => editor!.setNull(row))}>
              Set to null
            </Button>
          )}
          {edits?.remove && (
            <Button size="small" tabIndex={-1} onMouseDown={keepFocus} onClick={(e) => act(e, () => editor!.remove(row))}>
              Remove field
            </Button>
          )}
        </span>
      )}
    </div>
  );
});
