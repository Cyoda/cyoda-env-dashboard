import { useId, useMemo, useState, type CSSProperties } from 'react';
import { Button, theme, Typography } from 'antd';
import { useDarkTheme, useValueColours } from '../../../components/themeMode';
import { editsOf, misfitShape, onlyNull, type TreeEditor } from '../edit/useDraft';
import { pickable } from '../lib/conditions';
import { OffButton } from '../OffButton';
import { formatJson, kindOf, showValue, type Json } from '../lib/json';
import { typesLabel, uniqueKeysOf, type Model } from '../lib/model';
import { formatPath, getAt, type Path } from '../lib/path';
import { copyText, hasFieldHistory, preview, visibleRows, type Row } from '../lib/rows';
import type { Version } from '../lib/versions';
import type { useVersionData } from '../useEntity';
import { FieldHistory } from './FieldHistory';
import './side.css';

export interface SidePanelProps {
  /** The selected field; none for the whole entity. */
  row?: Row;
  data: Json;
  model?: Model;
  versions: Version[];
  /** The versions loaded for the selected field; the page loads them once, for the timeline too. */
  history: ReturnType<typeof useVersionData>;
  /** How the other version of a comparison is named, e.g. 'version 4'. */
  otherVersion?: string;
  onSelect(id?: string): void;
  onOpenVersion(transactionId: string): void;
  onCopy(text: string): void;
  /** Shows a set object or list by itself. */
  onOpenAlone(row: Row): void;
  /** Whether the panel is shown; the page keeps it, so it holds while versions change. */
  shown: boolean;
  onShown(shown: boolean): void;
  /** While editing: the row's actions on the draft. */
  editor?: TreeEditor;
  /** After one of them. */
  onEdited?(row: Row): void;
  /** Said under the actions, e.g. why there are none while the JSON editor is shown. */
  note?: string;
  /** Whether the selected field is ticked to find entities. */
  picked?: boolean;
  /** Adds the field to the search or takes it out; without it, finding entities is not offered. */
  onPick?(row: Row): void;
  /** Why the field cannot be ticked: Add to the search is then off, with the reason. */
  pickOff?: string;
}

const NONE: ReadonlySet<string> = new Set();
const FIRST = 5;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Set leaf rows, and the top-most places only the model has. */
function countRows(data: Json, model: Model | undefined): { set: number; unset: number } {
  const rows = visibleRows({ data, model, root: [], open: NONE, openAll: true, showUnset: model !== undefined });
  let set = 0;
  let unset = 0;
  const ids = new Map(rows.map((r) => [r.id, r]));
  for (const row of rows) {
    if (row.set && row.shape === 'leaf') set++;
    if (!row.set && (row.parent === undefined || ids.get(row.parent)?.set)) unset++;
  }
  return { set, unset };
}

function Types({ row, model }: { row: Row; model: Model }) {
  const node = row.node;
  if (!node) return <p className="entity-side__sub">not in the model</p>;
  const nullOnly = node.types.length === 1 && node.types[0] === 'NULL' && !node.fields && !node.element;
  return (
    <>
      <h3>Type of this field</h3>
      <span className="entity-side__chip">{typesLabel(node)}</span>
      {nullOnly && <p className="entity-side__sub">The model has only seen null here.</p>}
      {(() => {
        const keys = uniqueKeysOf(model, row.path);
        return keys.length > 0 ? (
          <p className="entity-side__sub">
            Part of the unique {keys.length === 1 ? 'key' : 'keys'} <code>{keys.join(', ')}</code>.
          </p>
        ) : null;
      })()}
    </>
  );
}

function Shortcuts() {
  const keys: [string, string][] = [
    ['/', 'search names, values and paths'],
    ['[ ]', 'previous and next version'],
    ['↑ ↓', 'move between rows'],
    ['→ ←', 'open and close a row'],
    ['Space', 'tick a field to find entities'],
    ['Esc', 'deselect the field'],
  ];
  return (
    <>
      <h3>Keys</h3>
      <dl className="entity-side__keys">
        {keys.map(([key, what]) => (
          <div key={key}>
            <dt>
              <Typography.Text keyboard>{key}</Typography.Text>
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** Where the innermost list position is in the path; -1 outside a list. */
function innermostList(path: Path): number {
  return path.map((s) => typeof s).lastIndexOf('number');
}

/** The same for every element of the innermost list, so the siblings stay mounted (and keep the focus) when one is chosen. */
function listKey(row: Row, at: number): string {
  return formatPath(row.path.map((s, k) => (k === at ? '*' : s)));
}

/** The same field in the other elements of the innermost list, the selected one among them. */
function Siblings({ row, at, data, onSelect }: { row: Row; at: number; data: Json; onSelect(id: string): void }) {
  const [all, setAll] = useState(false);
  const list = at < 0 ? undefined : getAt(data, row.path.slice(0, at));
  if (!Array.isArray(list) || list.length < 2) return null;
  const mine = row.path[at] as number;
  const indexes = all || list.length <= FIRST + 1 ? list.map((_, i) => i) : [...new Set([...list.slice(0, FIRST).keys(), mine])];
  const pathAt = (i: number): Path => row.path.map((s, k) => (k === at ? i : s));
  return (
    <>
      <h3>In every element of {formatPath(row.path.slice(0, at))}</h3>
      <ul className="entity-side__entries" aria-label="The same field in every element">
        {indexes.map((i) => {
          const other = getAt(data, pathAt(i));
          return (
            <li key={i}>
              <button
                type="button"
                className="entity-side__entry"
                aria-current={i === mine ? 'true' : undefined}
                onClick={() => onSelect(formatPath(pathAt(i)))}
              >
                <span className="entity-side__no">{i}</span>
                <span className="entity-side__old">{other === undefined ? 'not set' : preview(other)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {indexes.length < list.length && (
        <Button size="small" onClick={() => setAll(true)}>
          Show all {list.length}
        </Button>
      )}
    </>
  );
}

/** The whole entity, or the selected field with its history. Can be hidden. */
export function SidePanel(props: SidePanelProps) {
  const { row, data, model, versions, history, otherVersion, onSelect, onOpenVersion, onCopy, onOpenAlone, shown, onShown, editor, onEdited, note } =
    props;
  const { picked, onPick, pickOff } = props;
  const { token } = theme.useToken();
  const values = useValueColours();
  const dark = useDarkTheme();
  const bodyId = useId();

  const removed = row?.change === 'removed';
  const hasHistory = hasFieldHistory(row);

  const whole = row === undefined;
  const counts = useMemo(() => (whole ? countRows(data, model) : undefined), [whole, data, model]);

  const colours = {
    '--entity-side-line': token.colorBorderSecondary,
    '--entity-side-sub': token.colorTextSecondary,
    '--entity-side-fill': token.colorFillQuaternary,
    '--entity-side-hover': token.colorFillTertiary,
    '--entity-side-selected': token.colorPrimaryBg,
    '--entity-side-radius': `${token.borderRadius}px`,
    '--entity-side-mono': token.fontFamilyCode,
    '--entity-side-number': values.number,
    '--entity-side-boolean': values.boolean,
    // As the tree's problems: the 7th shade on light, the 9th on dark (WCAG AA).
    '--entity-side-problem': dark ? token.red9 : token.red7,
  } as CSSProperties;

  const toggle = (
    <Button
      size="small"
      aria-expanded={shown}
      aria-controls={bodyId}
      onClick={() => onShown(!shown)}
    >
      {shown ? 'Hide the side panel' : 'Show the side panel'}
    </Button>
  );

  let body: React.ReactNode = null;
  if (shown && row === undefined && counts) {
    body = (
      <>
        <h2>Whole entity</h2>
        <p>
          {`${plural(counts.set, 'value set', 'values set')}.${
            model === undefined
              ? ''
              : ` The model has ${plural(counts.unset, 'more field', 'more fields')} that ${counts.unset === 1 ? 'is' : 'are'} not set here.`
          }`}
        </p>
        {model !== undefined && (
          <>
            <h3>Unique keys</h3>
            {model.uniqueKeys.length === 0 ? (
              <p className="entity-side__sub">The model has no unique keys.</p>
            ) : (
              <ul className="entity-side__plain">
                {model.uniqueKeys.map((k) => (
                  <li key={k.id}>
                    <code>{k.id}</code>: <code>{k.fields.join(', ')}</code>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        <h3>Select a field</h3>
        <p className="entity-side__sub">You then see the types it may have, its past values, and which versions changed it.</p>
        <Shortcuts />
      </>
    );
  } else if (shown && row !== undefined) {
    // The value as JSON, so that the string "5" does not read as the number 5.
    const value = (row.set || removed) && row.value !== undefined ? row.value : undefined;
    const text = value === undefined ? undefined : row.shape === 'leaf' ? showValue(value) : formatJson(value);
    const other = otherVersion ?? 'the other version';
    // While editing, a removed row is one this edit removed.
    const name = removed ? (editor ? `${row.id} before your edit` : `${String(row.name)} in ${other}`) : row.id;
    const at = innermostList(row.path);
    const edits = editor ? editsOf(row, editor) : undefined;
    // The tree may have no room for the problem of a value: here it is in full.
    const problem = edits?.value ? editor!.inputOf(row).problem : undefined;
    const edit = (run: (r: Row) => void) => () => {
      run(row);
      onEdited?.(row);
    };
    body = (
      <>
        <h2>Field</h2>
        {removed ? (
          <p className="entity-side__sub">
            {editor ? 'You removed this field. Undo brings it back.' : `This field is only in ${other}.`}
          </p>
        ) : (
          <p className="entity-side__path">{row.id}</p>
        )}
        {problem !== undefined && <p className="entity-side__problem">{`Not taken over: ${problem}`}</p>}
        {value === undefined ? (
          <p className="entity-side__sub">Not set in this version.</p>
        ) : (
          <div
            className={`entity-side__value entity-side__value--${kindOf(value)}`}
            role="region"
            aria-label={`Value of ${name}`}
            tabIndex={0}
            style={{ maxHeight: '18em', overflow: 'auto' }}
          >
            {text}
          </div>
        )}
        <div className="entity-side__actions">
          {!removed && row.set && (
            <Button size="small" onClick={() => onCopy(copyText(row, 'value'))}>
              Copy value
            </Button>
          )}
          {!removed && (
            <Button size="small" onClick={() => onCopy(copyText(row, 'path'))}>
              Copy path
            </Button>
          )}
          {!removed && row.set && row.shape !== 'leaf' && !row.empty && (
            <Button size="small" onClick={() => onOpenAlone(row)}>
              Open alone
            </Button>
          )}
          {onPick && pickable(row) && (
            // One button whose name says what it does: no pressed state besides. A tick can always be taken back.
            <OffButton
              size="small"
              label={picked ? 'Remove from the search' : 'Add to the search'}
              off={!picked && pickOff !== undefined}
              reason={picked ? undefined : pickOff}
              onClick={() => onPick(row)}
            />
          )}
          {edits?.setNull && (
            <Button size="small" onClick={edit(editor!.setNull)}>
              Set to null
            </Button>
          )}
          {edits?.remove && (
            <Button size="small" onClick={edit(editor!.remove)}>
              Remove field
            </Button>
          )}
          {edits?.undo && (
            <Button size="small" onClick={edit(editor!.undo)}>
              Undo
            </Button>
          )}
          <Button size="small" aria-keyshortcuts="Escape" onClick={() => onSelect(undefined)}>
            Deselect (Esc)
          </Button>
        </div>
        {note && <p className="entity-side__sub">{note}</p>}
        {model !== undefined && <Types row={row} model={model} />}
        {editor && onlyNull(row) && <p className="entity-side__sub">A first value here needs a change of the model.</p>}
        {editor && misfitShape(row) && (
          <p className="entity-side__sub">The model has no input for a value like this here. Change it in the JSON.</p>
        )}
        {hasHistory && (
          <>
            <h3>{row.shape === 'leaf' ? 'History of this field' : 'Versions that changed something inside'}</h3>
            {at >= 0 && (
              <p className="entity-side__sub">
                This follows the position, not the element: if one was inserted before it, position{' '}
                {String(row.path[at])} was another element.
              </p>
            )}
            <FieldHistory versions={versions} path={row.path} data={history} onOpenVersion={onOpenVersion} />
          </>
        )}
        {!removed && <Siblings key={listKey(row, at)} row={row} at={at} data={data} onSelect={onSelect} />}
      </>
    );
  }

  return (
    <aside
      className={`entity-side${shown ? '' : ' entity-side--hidden'}`}
      style={colours}
      aria-label="Selected field"
    >
      <div className="entity-side__top">{toggle}</div>
      <div id={bodyId}>{body}</div>
    </aside>
  );
}
