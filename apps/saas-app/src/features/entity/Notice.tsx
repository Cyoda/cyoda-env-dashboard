import type { ReactNode } from 'react';
import { Alert, Button } from 'antd';
import dayjs from 'dayjs';
import { versionLabel, type Version } from './lib/versions';

export interface NoticeProps {
  /** The version named in the link does not exist. */
  missingVersion: boolean;
  /** The field named in the link, when the shown version does not have it. */
  missingField?: string;
  /** An earlier version is shown: which one, if the versions are known, and of how many. */
  earlier?: { version?: Version; of: number };
  /** The deletion, when the entity was deleted. */
  deleted?: Version;
  onLatest(): void;
}

/** A time as the notices write it. */
function whenText(time: string): string {
  const day = dayjs(time);
  return day.isValid() ? day.format('D MMM YYYY, HH:mm') : time;
}

/** What the person must know about what is shown. A polite live region, always there. */
export function Notice({ missingVersion, missingField, earlier, deleted, onLatest }: NoticeProps) {
  const notes: { key: string; type: 'info' | 'warning'; text: string; action?: ReactNode }[] = [];
  if (deleted) {
    const by = deleted.person ? ` by ${deleted.person}` : '';
    notes.push({
      key: 'deleted',
      type: 'warning',
      text: `This entity was deleted on ${whenText(deleted.time)}${by}. It can be read, not changed.`,
    });
  }
  if (missingVersion) {
    notes.push({ key: 'version', type: 'info', text: 'The version in this link was not found. This is the latest one.' });
  }
  if (earlier) {
    const { version, of } = earlier;
    notes.push({
      key: 'earlier',
      type: 'warning',
      text: version
        ? `This is version ${version.number} of ${of}, ${versionLabel(version)}, from ${whenText(version.time)}.`
        : 'This is an earlier version.',
      action: (
        <Button size="small" onClick={onLatest}>
          Show the latest version
        </Button>
      ),
    });
  }
  if (missingField) {
    notes.push({ key: 'field', type: 'info', text: `The field ${missingField} does not exist in this version.` });
  }

  return (
    <div className="entity-page__notices" role="status" aria-live="polite">
      {notes.map((note) => (
        <Alert key={note.key} role="none" type={note.type} message={note.text} action={note.action} />
      ))}
    </div>
  );
}
