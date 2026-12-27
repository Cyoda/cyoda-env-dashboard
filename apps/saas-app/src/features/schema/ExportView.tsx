import { lazy, Suspense, useMemo, useState, type KeyboardEvent } from 'react';
import { Button, Input, Spin } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, CopyOutlined, DownloadOutlined } from '@ant-design/icons';
import { indentJson } from '../../api/indentJson';
import type { ExportFormat } from '../../api/models';
import { useModelExport } from '../../api/queries';
import type { ModelRef } from '../../api/workflows';
import { downloadText, useCopyText } from '../../components/textActions';
import { NotLoaded } from './NotLoaded';

const CodeView = lazy(() => import('../../components/CodeView').then((m) => ({ default: m.CodeView })));

const FORMATS: Record<ExportFormat, { name: string; file: string }> = {
  SIMPLE_VIEW: { name: 'Simple Schema', file: 'simple' },
  JSON_SCHEMA: { name: 'JSON Schema', file: 'schema' },
};

function countText(hit: number, count: number): string {
  if (count === 0) return 'No matches';
  if (hit >= 0) return `${hit + 1} of ${count}`;
  return `${count} ${count === 1 ? 'match' : 'matches'}`;
}

/** A model as cyoda-go exports it: the text as sent, only indented, to read, search, copy and save. */
export function ExportView({ modelRef, format }: { modelRef: ModelRef; format: ExportFormat }) {
  const { data, error, isError, refetch } = useModelExport(modelRef, format);
  const text = useMemo(() => (data === undefined ? undefined : indentJson(data)), [data]);
  const copy = useCopyText();
  const [query, setQuery] = useState('');
  // The match shown, from 0; -1 before stepping.
  const [hit, setHit] = useState(-1);
  const [count, setCount] = useState(0);
  const { name, file } = FORMATS[format];

  if (text === undefined) return isError ? <NotLoaded what={`The ${name}`} error={error} onAgain={() => void refetch()} /> : <Spin />;

  const step = (direction: 1 | -1) => {
    if (count === 0) return;
    if (hit < 0) setHit(direction > 0 ? 0 : count - 1);
    else setHit((hit + direction + count) % count);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    step(event.shiftKey ? -1 : 1);
  };
  const searching = query.trim() !== '';

  return (
    <>
      <div className="schema__bar">
        <Input
          type="search"
          className="schema__search"
          aria-label="Find in this schema"
          placeholder="Find in this schema"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setHit(-1);
          }}
          onKeyDown={onKeyDown}
        />
        <span role="status">{searching && countText(hit, count)}</span>
        {searching && (
          <>
            <Button aria-label="Previous match" title="Previous match (Shift+Enter)" icon={<ArrowUpOutlined aria-hidden="true" />} onClick={() => step(-1)} />
            <Button aria-label="Next match" title="Next match (Enter)" icon={<ArrowDownOutlined aria-hidden="true" />} onClick={() => step(1)} />
          </>
        )}
        <span className="schema__end">
          <Button icon={<CopyOutlined aria-hidden="true" />} onClick={() => void copy(text)}>Copy</Button>
          <Button
            icon={<DownloadOutlined aria-hidden="true" />}
            onClick={() => downloadText(`${modelRef.entityName}.${modelRef.modelVersion}.${file}.json`, text)}
          >
            Download
          </Button>
        </span>
      </div>
      <div className="schema__code">
        <Suspense fallback={<Spin />}>
          <CodeView text={text} label={name} query={query} hit={hit} onHits={setCount} />
        </Suspense>
      </div>
    </>
  );
}
