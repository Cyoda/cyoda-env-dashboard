import { Alert, Button } from 'antd';
import type { Change } from '../lib/compare';
import { showValue } from '../lib/json';
import { formatPath, type Path } from '../../../api/schema/path';

export interface RedoListProps {
  /** Changes of mine that a rebase could not place on the newer version. */
  changes: Change[];
  /** Selects the row of a path. */
  onSelect(path: Path): void;
}

/** What is left to redo by hand after a rebase: each path, a way to its row, and my value. Shown while editing. */
export function RedoList({ changes, onSelect }: RedoListProps) {
  const title = changes.length === 1 ? 'Redo this change' : `Redo these ${changes.length} changes`;
  return (
    <section aria-label={title}>
      <Alert
        role="none"
        type="warning"
        message={title}
        description={
          <>
            <p className="entity-page__redo-why">They could not be placed on the newer version. Your value is shown next to each.</p>
            <ul className="entity-page__redo">
              {changes.map((change) => {
                const path = formatPath(change.path);
                return (
                  <li key={path}>
                    <Button type="link" size="small" className="entity-page__redo-path" onClick={() => onSelect(change.path)}>
                      {path}
                    </Button>{' '}
                    {change.kind === 'removed' || change.after === undefined ? 'removed' : <code>{showValue(change.after)}</code>}
                  </li>
                );
              })}
            </ul>
          </>
        }
      />
    </section>
  );
}
