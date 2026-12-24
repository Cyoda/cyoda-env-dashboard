import type { ReactNode } from 'react';
import { Alert, Button } from 'antd';
import { keepsNumbers } from '../../api/exactJson';
import type { Version } from './lib/versions';
import { whenText } from './timeline/format';

export interface NoticeProps {
  /** The version named in the link does not exist. */
  missingVersion: boolean;
  /** The version named in the link exists but could not be loaded: its number, if known. */
  failedVersion?: { number?: number };
  onRetryVersion?(): void;
  /** The version being loaded, while the one before stays on show: its number, if known. */
  loadingVersion?: { number?: number };
  /** The part named in the link, when the shown version does not have it. */
  missingPart?: string;
  /** The field named in the link, when the shown version does not have it. */
  missingField?: string;
  /** An earlier version is shown: which one, if the versions are known, and of how many. */
  earlier?: { version?: Version; of: number };
  /** The deletion, when the entity was deleted. */
  deleted?: Version;
  /** What a save just did: "Saved as version 9.", and what changed in the model. */
  saved?: string;
  /** An edit kept while the person signed in again goes on. */
  restored?: boolean;
  /** Said to screen readers only, such as "Copied": the toast that shows it is in no live region. */
  spoken?: string;
  onLatest(): void;
}

/** What the person must know about what is shown. A polite live region, always there. */
export function Notice(props: NoticeProps) {
  const { missingVersion, failedVersion, loadingVersion, missingPart, missingField, earlier, deleted, saved, restored, onLatest } = props;
  const notes: { key: string; type: 'info' | 'warning' | 'success'; text: string; action?: ReactNode }[] = [];
  if (saved) notes.push({ key: 'saved', type: 'success', text: saved });
  if (restored) notes.push({ key: 'restored', type: 'info', text: 'Your unsaved changes are back.' });
  if (deleted) {
    const by = deleted.person ? ` by ${deleted.person}` : '';
    notes.push({
      key: 'deleted',
      type: 'warning',
      text: `This entity was deleted on ${whenText(deleted.time)}${by}. You see its last version.`,
    });
  }
  if (missingVersion) {
    notes.push({ key: 'version', type: 'info', text: 'The version in this link was not found. This is the latest one.' });
  }
  if (failedVersion) {
    const which = failedVersion.number === undefined ? 'The version in this link' : `Version ${failedVersion.number}`;
    notes.push({
      key: 'failed',
      type: 'warning',
      text: `${which} could not be loaded. This is the latest one.`,
      action: (
        <Button size="small" onClick={props.onRetryVersion}>
          Try again
        </Button>
      ),
    });
  }
  if (loadingVersion) {
    const which = loadingVersion.number === undefined ? 'the version' : `version ${loadingVersion.number}`;
    notes.push({ key: 'loading', type: 'info', text: `Loading ${which}…` });
  }
  if (earlier) {
    const { version, of } = earlier;
    notes.push({
      key: 'earlier',
      type: 'warning',
      text: version
        ? `This is version ${version.number} of ${of}, from ${whenText(version.time)}.`
        : 'This is an earlier version.',
      action: (
        <Button size="small" onClick={onLatest}>
          Back to the latest
        </Button>
      ),
    });
  }
  if (missingPart) {
    notes.push({ key: 'part', type: 'info', text: `The part ${missingPart} does not exist in this version. This is the whole entity.` });
  }
  if (missingField) {
    notes.push({ key: 'field', type: 'info', text: `The field ${missingField} does not exist in this version.` });
  }
  if (!keepsNumbers()) {
    notes.push({
      key: 'numbers',
      type: 'warning',
      text:
        'This browser cannot show numbers with many digits exactly: long numbers may be rounded, and a change of digits alone (1.0 to 1) is not seen when versions are compared.',
    });
  }

  return (
    <div className="entity-page__notices" role="status" aria-live="polite">
      {notes.map((note) => (
        <Alert key={note.key} role="none" type={note.type} message={note.text} action={note.action} />
      ))}
      {props.spoken && <span className="entity-page__sr">{props.spoken}</span>}
    </div>
  );
}
