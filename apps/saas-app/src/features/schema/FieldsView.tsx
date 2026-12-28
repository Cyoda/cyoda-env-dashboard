import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Alert, Button, Input, Space, Spin, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CaretDownOutlined, CaretRightOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { tabAddress } from '../../addresses';
import { writeAskedField } from '../../api/instances';
import { useModelExport } from '../../api/queries';
import type { ModelRef } from '../../api/workflows';
import { readFields, shownFields, type Field } from './fields';
import { NotLoaded } from './NotLoaded';

const { Text } = Typography;

/** As many rows are drawn at a time; a model with more fields shows only its top level at first. */
const MOST = 200;

/** 18 px a level up to depth 6, then 8 px, as in the data of an entity; schema.css takes less in a narrow window. */
const indent = (depth: number) => ({ '--indent': `${Math.min(depth, 6) * 18 + Math.max(0, depth - 6) * 8}px` }) as CSSProperties;

/** Which rows are open: one answer for all, but for the rows in `except`. */
interface Openness {
  /** Undefined until Expand all or Collapse all is used: the size of the model decides. */
  all?: boolean;
  except: ReadonlySet<string>;
}
const AS_BEFORE: Openness = { except: new Set() };

const toggled = ({ all, except }: Openness, path: string): Openness => {
  const next = new Set(except);
  if (!next.delete(path)) next.add(path);
  return { all, except: next };
};

const Keys = ({ field }: { field: Field }) => (
  <Space size={4} wrap>
    {field.uniqueKeys.map(({ id, fields }) => (
      <Tag key={id} title={`Unique key ${id}: ${fields.join(', ')}`} className="schema__key">{id}</Tag>
    ))}
  </Space>
);

/** The fields of a model with the types each may have, and the way from a field to the entities that have a value in it. */
export function FieldsView({ modelRef }: { modelRef: ModelRef }) {
  const { data, error, isError, refetch } = useModelExport(modelRef, 'SIMPLE_VIEW');
  const model = useMemo(() => {
    if (data === undefined) return undefined;
    try {
      return readFields(data);
    } catch {
      return 'unreadable';
    }
  }, [data]);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState(AS_BEFORE);
  // With a filter all rows are open until they are closed, and again with the next letter.
  const [openFound, setOpenFound] = useState(AS_BEFORE);
  const [limit, setLimit] = useState(MOST);
  const list = useRef<HTMLDivElement>(null);
  // The first of the last rows shown: the keyboard goes on from there, as the button is gone.
  const [resume, setResume] = useState<number>();
  useEffect(() => {
    if (resume === undefined) return;
    list.current?.querySelectorAll<HTMLElement>('tbody > tr')[resume]?.focus({ preventScroll: true });
    setResume(undefined);
  }, [resume]);
  // Decided once: a field that is new later does not close the others.
  const small = useRef<boolean>();

  if (model === undefined) return isError ? <NotLoaded what="The fields" error={error} onAgain={() => void refetch()} /> : <Spin />;
  if (model === 'unreadable') {
    return <Alert type="warning" message="cyoda-go's answer cannot be read as fields. Simple Schema shows it as it was sent." />;
  }

  const { fields, unlocked } = model;
  small.current ??= fields.length <= MOST;
  const filtering = filter.trim() !== '';
  const { all = filtering || small.current, except } = filtering ? openFound : open;
  const isOpen = (path: string) => all !== except.has(path);
  const change = filtering ? setOpenFound : setOpen;
  const rows = shownFields(fields, filter, isOpen);
  const more = rows.length - limit;

  const columns: ColumnsType<Field> = [
    {
      title: 'Field',
      key: 'name',
      render: (_, field) => (
        <div className="schema__field" style={indent(field.depth)}>
          <span className="schema__name">
            {field.container ? (
              <Button
                type="text"
                size="small"
                className="schema__twisty"
                aria-expanded={isOpen(field.path)}
                aria-label={`Fields of ${field.path}`}
                icon={isOpen(field.path) ? <CaretDownOutlined aria-hidden="true" /> : <CaretRightOutlined aria-hidden="true" />}
                onClick={() => change((was) => toggled(was, field.path))}
              />
            ) : (
              <span className="schema__twisty" />
            )}
            <code title={field.path}>{field.name}</code>
          </span>
          {/* In a narrow window, in place of their column. */}
          {field.uniqueKeys.length > 0 && <div className="schema__keys-below"><Keys field={field} /></div>}
        </div>
      ),
    },
    { title: 'Path', key: 'path', className: 'schema__wide', render: (_, field) => <code data-testid="path">{field.path}</code> },
    { title: 'Types', key: 'types', render: (_, field) => <code className="schema__types">{field.types}</code> },
    { title: 'Unique keys', key: 'keys', className: 'schema__wide', render: (_, field) => <Keys field={field} /> },
    {
      title: 'Search',
      key: 'search',
      render: (_, { searches }) => (
        <Space size={[16, 4]} wrap>
          {searches.map((search, i) => {
            const text = i === 0 ? 'Search by this' : 'Search by its elements';
            return (
              <Link key={search.path} to={tabAddress(modelRef, 'entities')} state={writeAskedField(search)} aria-label={`${text}: ${search.path}`}>
                {text}
              </Link>
            );
          })}
        </Space>
      ),
    },
  ];

  let body: React.ReactNode;
  if (fields.length === 0) body = <Text>This model has no fields.</Text>;
  else {
    body = (
      <>
        <div className="schema__bar">
          <Input
            type="search"
            className="schema__search"
            aria-label="Filter fields"
            placeholder="Filter by name or path"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              setOpenFound(AS_BEFORE);
              setLimit(MOST);
            }}
          />
          <Button onClick={() => change({ all: true, except: new Set() })}>Expand all</Button>
          <Button onClick={() => change({ all: false, except: new Set() })}>Collapse all</Button>
        </div>
        <div role="status">{rows.length === 0 && 'No field has that in its name or path.'}</div>
        {rows.length > 0 && (
          <div ref={list} className="schema__fields">
            <Table rowKey="path" columns={columns} dataSource={rows.slice(0, limit)} pagination={false} size="small" onRow={() => ({ tabIndex: -1 })} />
          </div>
        )}
        {more > 0 && (
          <Button
            className="schema__more"
            onClick={() => {
              setLimit(limit + MOST);
              if (more <= MOST) setResume(limit);
            }}
          >
            {`Show ${Math.min(MOST, more)} more of ${more.toLocaleString('en-GB')}`}
          </Button>
        )}
      </>
    );
  }

  return (
    <>
      {unlocked && <Alert type="info" showIcon message="This model is not locked. Its fields may still change." />}
      {body}
    </>
  );
}
