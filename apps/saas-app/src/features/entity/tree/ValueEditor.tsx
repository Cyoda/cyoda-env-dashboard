import { Input, Select } from 'antd';
import type { TreeEditor } from '../edit/useDraft';
import { choices } from '../../../api/schema/model';
import { preview, type Row } from '../lib/rows';

/** The focusable controls of the editors in the rows, in their order. */
export const EDIT_CONTROLS = '.entity-tree__editor input';

interface ValueEditorProps {
  row: Row;
  editor: TreeEditor;
  /** The id of the element that shows the problem of the row. */
  problemId: string;
}

const BOOLEANS = [
  { value: 'true', label: 'true' },
  { value: 'false', label: 'false' },
];

/**
 * The value of a row while editing: with several types a choice of the type
 * to save, then an input for it; true or false for BOOLEAN; the preview for
 * an object or a list. What was typed stays as typed, with its problem.
 */
export function ValueEditor({ row, editor, problemId }: ValueEditorProps) {
  const { text, type, problem } = editor.inputOf(row);
  const kinds = row.node ? choices(row.node) : [];
  const placeholder = row.value === null ? 'null' : row.value === undefined ? 'not set' : undefined;
  const label = `Value of ${row.id}`;

  let control: React.ReactNode;
  if (type === 'OBJECT' || type === 'ARRAY') {
    control = (
      <span className="entity-tree__text entity-tree__preview" data-testid="value">
        {row.value === undefined || row.value === null ? 'not set' : preview(row.value)}
      </span>
    );
  } else if (type === 'NULL') {
    control = (
      <span className="entity-tree__text entity-tree__null" data-testid="value">
        null
      </span>
    );
  } else if (type === 'BOOLEAN') {
    control = (
      <Select
        size="small"
        className="entity-tree__input"
        aria-label={label}
        value={text === 'true' || text === 'false' ? text : undefined}
        placeholder={placeholder}
        options={BOOLEANS}
        onChange={(value: string) => editor.setText(row, value)}
        popupMatchSelectWidth={false}
      />
    );
  } else {
    control = (
      <Input
        size="small"
        className="entity-tree__input"
        aria-label={label}
        value={text}
        placeholder={placeholder}
        status={problem === undefined ? undefined : 'error'}
        aria-invalid={problem === undefined ? undefined : true}
        aria-describedby={problem === undefined ? undefined : problemId}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => editor.setText(row, event.target.value)}
      />
    );
  }

  return (
    <span className="entity-tree__editor">
      {kinds.length > 1 && (
        <Select
          size="small"
          className="entity-tree__type"
          aria-label={`Type to save ${row.id} as`}
          value={type}
          options={kinds.map((k) => ({ value: k, label: k }))}
          onChange={(value: string) => editor.setType(row, value)}
          popupMatchSelectWidth={false}
        />
      )}
      {control}
    </span>
  );
}
