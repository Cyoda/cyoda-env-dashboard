/**
 * Instances — the list of a model's entities, or the entities a search with conditions finds.
 *
 * Spec: docs/superpowers/specs/2026-04-17-cloud-instances-design.md §3.6;
 * docs/superpowers/specs/2026-12-16-entity-viewer-design.md §7 (the results of a search, page by page)
 */
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Input, Space, Table, Typography } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { ModelPicker } from '../../components/ModelPicker';
import type { ModelRef } from '../../api/workflows';
import type { QueryCondition } from '../../api/workflows/workflowDocTypes';
import {
  allOf,
  getInstancesGateway,
  readFindRequest,
  writeFindRequest,
  type EntitySummary,
  type FindRequest,
} from '../../api/instances';
import { useSearchJob, useSearchPage, type SearchJob } from '../../api/instances/searchJob';
import { AdvancedSearchDrawer } from './AdvancedSearchDrawer';
import { cellText, columnTitle } from './columns';

const { Title, Text } = Typography;
const PAGE_SIZE = 20;
/** The chip of the search typed in the Advanced drawer. */
const ADVANCED = 'Advanced search';

const CHIPS: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, listStyle: 'none', margin: 0, padding: 0 };
const CHIP: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4 };

const sameModel = (a: ModelRef, b: ModelRef) => a.entityName === b.entityName && a.modelVersion === b.modelVersion;

/** How far the search has come: running, cancelled, done, expired or failed. The page puts it in a live region. */
function SearchState({ job, cancelled, onCancel, onAgain }: {
  job: SearchJob;
  cancelled: boolean;
  onCancel(): void;
  onAgain(): void;
}) {
  const again = <Button size="small" onClick={onAgain}>Search again</Button>;
  if (cancelled) {
    return <Space><Text>Search cancelled.</Text>{again}</Space>;
  }
  switch (job.state) {
    case 'done':
      return <Text>{`${(job.total ?? 0).toLocaleString('en-GB')} found`}</Text>;
    case 'expired':
      return <Alert role="none" type="warning" showIcon message="This result has expired." action={again} />;
    case 'failed':
      return <Alert role="none" type="error" showIcon message={job.detail ?? 'The search failed.'} action={again} />;
    default:
      // cyoda-go tells only that it runs, so the time taken is all there is to show. A timer is not read
      // out at each second.
      return (
        <Space>
          <Text>Searching… <span role="timer">{`${job.seconds} s`}</span></Text>
          <Button size="small" onClick={onCancel}>Cancel</Button>
        </Space>
      );
  }
}

export const Instances: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const entityName = searchParams.get('entityName') ?? '';
  const modelVersion = Number(searchParams.get('modelVersion'));
  const page = Number(searchParams.get('page') ?? '1');
  const modelRef: ModelRef | null = entityName && !Number.isNaN(modelVersion)
    ? { entityName, modelVersion } : null;

  const [idsRaw, setIdsRaw] = useState('');
  const [idsError, setIdsError] = useState<string | null>(null);
  const [filteredIds, setFilteredIds] = useState<string[] | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // A search with conditions lives in the history entry, never in the address: it holds values.
  const stored = useMemo(() => readFindRequest(location.state), [location.state]);
  const find: FindRequest | undefined =
    stored && modelRef && sameModel(stored.modelRef, modelRef) && stored.conditions.length > 0 ? stored : undefined;
  const condition = useMemo(() => find && allOf(find.conditions.map((c) => c.condition)), [find]);
  const searchKey = find && JSON.stringify([find.modelRef, condition]);

  // Cancel stops the search that runs: the job hook cancels a search it no longer gets.
  const [cancelledKey, setCancelledKey] = useState<string>();
  const cancelled = searchKey !== undefined && cancelledKey === searchKey;
  const job = useSearchJob(cancelled ? undefined : find?.modelRef, cancelled ? undefined : condition);
  // The page of the result, from 0; a new search starts at the first.
  const [at, setAt] = useState<{ key?: string; page: number }>({ page: 0 });
  const resultPage = at.key === searchKey ? at.page : 0;
  const found = useSearchPage(job, resultPage, PAGE_SIZE);

  const query = useQuery({
    queryKey: ['instances', 'list', modelRef, page, filteredIds],
    // URL `page` is 1-indexed for humans; the API of cyoda-go is 0-indexed.
    queryFn: () => filteredIds
      ? getInstancesGateway().list(modelRef!, { entityIds: filteredIds })
      : getInstancesGateway().list(modelRef!, { pageSize: PAGE_SIZE, pageNumber: page - 1 }),
    enabled: modelRef !== null && find === undefined,
  });

  /** Puts the search in this history entry, or takes it out: reload and Back keep what it has now. */
  const setFind = (next: FindRequest | undefined) => {
    navigate(
      { pathname: location.pathname, search: location.search },
      { replace: true, state: next ? writeFindRequest(next) : null },
    );
  };

  // A new address has no state: another model drops the conditions.
  const setModel = (next: { entityName: string; modelVersion: number } | null) => {
    if (next === null) {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ entityName: next.entityName, modelVersion: String(next.modelVersion) }, { replace: true });
    }
  };

  const setPage = (next: number) => {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      p.set('page', String(next));
      return p;
    }, { replace: true });
  };

  const onIdSearch = () => {
    const ids = idsRaw.split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.length > 100) {
      setIdsError(`Too many IDs (${ids.length}). Refine to ≤100 or use Advanced Search.`);
      setFilteredIds(null);
      return;
    }
    setIdsError(null);
    setFilteredIds(ids.length > 0 ? ids : null);
    // The ids are searched instead of the conditions.
    if (find) setFind(undefined);
  };

  // The typed search becomes one more chip, in place of an earlier typed one.
  const onAdvancedSearch = (criterion: QueryCondition) => {
    if (!modelRef) return;
    const kept = find?.conditions.filter((c) => c.text !== ADVANCED) ?? [];
    setFilteredIds(null);
    setDrawerOpen(false);
    setFind({
      modelRef,
      conditions: [...kept, { text: ADVANCED, condition: criterion }],
      columns: find?.columns ?? [],
    });
  };

  // A removed chip hands the focus on to the one now in its place, or to the one before.
  const chipList = useRef<HTMLUListElement>(null);
  const focusNext = useRef<number>();
  useLayoutEffect(() => {
    const index = focusNext.current;
    if (index === undefined) return;
    focusNext.current = undefined;
    const buttons = chipList.current?.querySelectorAll<HTMLElement>('[data-remove]');
    if (buttons && buttons.length > 0) buttons[Math.min(index, buttons.length - 1)].focus();
  });

  const removeCondition = (index: number) => {
    if (!find) return;
    focusNext.current = index;
    const conditions = find.conditions.filter((_, i) => i !== index);
    setFind(conditions.length > 0 ? { ...find, conditions } : undefined);
  };

  const columns = [
    { title: 'Entity Id', dataIndex: 'entityId', width: 300, ellipsis: true },
    { title: 'Entity', dataIndex: 'entityName', width: 140, ellipsis: true },
    { title: 'Current Workflow', dataIndex: 'currentWorkflowName', width: 180, ellipsis: true },
    { title: 'State', dataIndex: 'state', width: 120, ellipsis: true },
    { title: 'Created', dataIndex: 'creationDate', width: 200, ellipsis: true },
    { title: 'Updated', dataIndex: 'lastUpdateTime', width: 200, ellipsis: true },
    // The searched fields, as cyoda-go stored them.
    ...(find?.columns ?? []).map((path) => ({
      key: path,
      title: columnTitle(path),
      render: (_: unknown, row: EntitySummary) => <code>{cellText(row.data, path)}</code>,
    })),
    {
      title: 'Action',
      width: 96,
      fixed: 'right' as const,
      render: (_: any, row: EntitySummary) => (
        // The id names the entity, and the entity names its model.
        <Button size="small" onClick={() => navigate(`/instances/${encodeURIComponent(row.entityId)}`)}>Open</Button>
      ),
    },
  ];

  const currentValue = modelRef ? { entityName: modelRef.entityName, modelVersion: modelRef.modelVersion } : null;
  const shown = find !== undefined && !cancelled && job.state === 'done';
  const pages = Math.max(1, Math.ceil((job.total ?? 0) / PAGE_SIZE));
  const toPage = (next: number) => setAt({ key: searchKey, page: next });

  return (
    <Space direction="vertical" style={{ width: '100%', padding: 16 }} size="middle">
      <Title level={1}>Instances</Title>
      <Space wrap>
        <ModelPicker value={currentValue} onChange={setModel} />
      </Space>
      <Space>
        <Input
          placeholder="Search by id (comma-separated)"
          value={idsRaw}
          onChange={(e) => setIdsRaw(e.target.value)}
          style={{ width: 360 }}
        />
        <Button onClick={onIdSearch}>Search</Button>
        <Button onClick={() => setDrawerOpen(true)}>Advanced</Button>
      </Space>
      {idsError && <Alert type="error" message={idsError} />}
      {find && (
        <>
          <ul ref={chipList} aria-label="Conditions" style={CHIPS}>
            {find.conditions.map((c, i) => (
              <li key={`${i}:${c.text}`} style={CHIP}>
                <code title={c.text}>{c.text}</code>
                <Button
                  size="small"
                  type="text"
                  data-remove=""
                  icon={<CloseOutlined />}
                  aria-label={`Remove ${c.text}`}
                  title="Remove"
                  onClick={() => removeCondition(i)}
                />
              </li>
            ))}
          </ul>
          <div role="status">
            <SearchState
              job={job}
              cancelled={cancelled}
              onCancel={() => setCancelledKey(searchKey)}
              onAgain={() => (cancelled ? setCancelledKey(undefined) : job.again())}
            />
          </div>
          {shown && found.isError && (
            <Alert
              type="error"
              message="This page could not be read."
              action={<Button size="small" onClick={() => void found.refetch()}>Try again</Button>}
            />
          )}
        </>
      )}
      {(find === undefined || shown) && (
        <Table
          rowKey="entityId"
          dataSource={find ? found.data?.items ?? [] : query.data?.items ?? []}
          columns={columns as any}
          pagination={false}
          loading={find ? found.isLoading : query.isLoading}
          size="small"
          scroll={{ x: 'max-content' }}
        />
      )}
      {shown && (
        <Space>
          <Button disabled={resultPage <= 0} onClick={() => toPage(resultPage - 1)}>Previous</Button>
          <span>{`Page ${resultPage + 1} of ${pages}`}</span>
          <Button disabled={resultPage >= pages - 1} onClick={() => toPage(resultPage + 1)}>Next</Button>
        </Space>
      )}
      {find === undefined && filteredIds === null && (
        <Space>
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Prev</Button>
          <span>Page {page}</span>
          <Button disabled={!(query.data?.hasMore ?? false)} onClick={() => setPage(page + 1)}>Next</Button>
        </Space>
      )}
      <AdvancedSearchDrawer key={drawerOpen ? 'open' : 'closed'} open={drawerOpen} onClose={() => setDrawerOpen(false)} onSearch={onAdvancedSearch} />
    </Space>
  );
};
