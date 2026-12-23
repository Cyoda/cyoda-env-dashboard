import { kindOf, showValue, type Json } from '../lib/json';
import { preview, type Row } from '../lib/rows';
import { splitMatch } from '../lib/search';

/** Long values are cut in the row; the tooltip shows this much, the side panel all. */
const TITLE = 500;

interface ValueCellProps {
  row: Row;
  /** E.g. 'version 5'. */
  otherVersion: string;
  /** Search text to mark. */
  query?: string;
}

/** The text with the parts that equal the query marked. */
export function Marked({ text, query }: { text: string; query?: string }) {
  if (!query) return <>{text}</>;
  const pieces = splitMatch(text, query);
  if (pieces.length === 1 && !pieces[0].hit) return <>{text}</>;
  return (
    <>
      {pieces.map((piece, i) => (piece.hit ? <mark key={i}>{piece.text}</mark> : piece.text))}
    </>
  );
}

/** The value of a row as JSON, and what the comparison says about it. */
export function ValueCell({ row, otherVersion, query }: ValueCellProps) {
  const note = noteOf(row, otherVersion);
  let value;
  if (!row.set || row.value === undefined) {
    value = (
      <span className="entity-tree__text entity-tree__unset" data-testid="value">
        not set
      </span>
    );
  } else {
    const text = row.shape === 'leaf' ? showValue(row.value) : row.open ? countOf(row.value) : preview(row.value);
    value = (
      <span
        className={`entity-tree__text entity-tree__${row.shape === 'leaf' ? kindOf(row.value) : 'preview'}`}
        data-testid="value"
        title={row.shape === 'leaf' ? cut(text) : undefined}
      >
        {row.shape === 'leaf' ? <Marked text={text} query={query} /> : text}
      </span>
    );
  }
  return (
    <span className="entity-tree__value">
      {value}
      {note && (
        <span className="entity-tree__note" title={note}>
          {note}
        </span>
      )}
    </span>
  );
}

function noteOf(row: Row, otherVersion: string): string | undefined {
  switch (row.change) {
    case 'changed':
      return `${otherVersion}: ${row.other === undefined ? '' : brief(row.other)}`;
    case 'added':
      return 'only in this version';
    case 'removed':
      return `only in ${otherVersion}`;
  }
  if (row.inside > 0 && !row.open) return `${row.inside} ${row.inside === 1 ? 'change' : 'changes'} inside`;
  return undefined;
}

function brief(value: Json): string {
  const kind = kindOf(value);
  return kind === 'list' || kind === 'object' ? preview(value) : cut(showValue(value), 60);
}

/** An open object or list shows only its size; its rows show the rest. */
function countOf(value: Json): string {
  return Array.isArray(value) ? `[${value.length}]` : `{${Object.keys(value as object).length}}`;
}

function cut(text: string, most = TITLE): string {
  return text.length > most ? `${text.slice(0, most - 1)}…` : text;
}
