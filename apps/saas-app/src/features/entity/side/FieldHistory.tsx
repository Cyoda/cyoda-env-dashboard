import { Button, Typography } from 'antd';
import { showValue, type Json } from '../lib/json';
import type { Path } from '../lib/path';
import { historyOf, versionLabel, type Version } from '../lib/versions';
import type { useVersionData } from '../useEntity';

type Loader = ReturnType<typeof useVersionData>;

/** A value of a container is cut for the tooltip too; a scalar is shown whole there. */
const TITLE_MAX = 5000;
const SHOWN_MAX = 300;

export interface FieldHistoryProps {
  versions: Version[];
  path: Path;
  data: Loader;
  onOpenVersion(transactionId: string): void;
}

function utc(time: string): string {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? time : `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

function local(time: string): string {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? time : date.toLocaleString();
}

function valueText(value: Json | undefined): { text: string; full: string } {
  if (value === undefined) return { text: 'not set', full: 'not set' };
  const full = showValue(value);
  const container = typeof value === 'object' && value !== null;
  return {
    text: full.length > SHOWN_MAX ? `${full.slice(0, SHOWN_MAX)}…` : full,
    full: container && full.length > TITLE_MAX ? `${full.slice(0, TITLE_MAX)}…` : full,
  };
}

/** The versions that changed the field, newest first, and what is still to load. */
export function FieldHistory({ versions, path, data, onOpenVersion }: FieldHistoryProps) {
  const { loaded, failed, loading, older, tooLarge, loadOlder, agree, retry } = data;
  const entries = historyOf(versions, loaded, path);
  const numbers = versions.filter((v) => v.transactionId !== undefined && failed.has(v.transactionId)).map((v) => v.number);

  return (
    <div className="entity-side__history">
      {tooLarge !== undefined && (
        <p>
          Each version is about {(tooLarge / 1_000_000).toFixed(1)} MB. Load 50 of them?{' '}
          <Button size="small" onClick={agree}>
            Load
          </Button>
        </p>
      )}
      {entries.length > 0 && (
        <ul className="entity-side__entries" aria-label="Versions that changed the field">
          {entries.map(({ version, value }) => {
            const shown = valueText(value);
            return (
              <li key={version.number}>
                <button
                  type="button"
                  className="entity-side__entry"
                  disabled={version.transactionId === undefined}
                  onClick={() => version.transactionId !== undefined && onOpenVersion(version.transactionId)}
                >
                  <span className="entity-side__no">{version.number}</span>
                  <span className="entity-side__old" title={shown.full}>
                    {shown.text}
                  </span>
                  <small>
                    <time dateTime={version.time} title={utc(version.time)}>
                      {local(version.time)}
                    </time>
                    {version.person !== undefined && `, ${version.person}`}, {versionLabel(version)}
                  </small>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {numbers.length > 0 && (
        <p role="alert">
          {numbers.length === 1 ? `Version ${numbers[0]} could not be loaded.` : `Versions ${numbers.join(', ')} could not be loaded.`}{' '}
          <Button size="small" onClick={retry}>
            Try again
          </Button>
        </p>
      )}
      {loading && <Typography.Text type="secondary">Loading…</Typography.Text>}
      {!loading && entries.length === 0 && numbers.length === 0 && tooLarge === undefined && (
        <Typography.Text type="secondary">No change in the versions loaded.</Typography.Text>
      )}
      {older > 0 && (
        <div>
          <Button size="small" onClick={loadOlder}>
            {older === 1 ? 'Load the older version' : `Load the ${older} older versions`}
          </Button>
        </div>
      )}
    </div>
  );
}
