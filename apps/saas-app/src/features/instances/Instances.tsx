/**
 * Instances — the list of a model's entities, or the entities a search with conditions finds.
 *
 * Spec: docs/superpowers/specs/2026-04-17-cloud-instances-design.md §3.6;
 * docs/superpowers/specs/2026-12-16-entity-viewer-design.md §7 (the results of a search, page by page)
 */
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, ConfigProvider, Input, Space, Table, Tooltip, Typography, theme, type InputRef } from 'antd';
import type { SorterResult } from 'antd/es/table/interface';
import { CloseOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { ModelPicker } from '../../components/ModelPicker';
import { LocalTime } from '../../components/LocalTime';
import type { ModelRef } from '../../api/workflows';
import type { QueryCondition } from '../../api/workflows/workflowDocTypes';
import {
  allOf,
  getInstancesGateway,
  META_SORT,
  readFindRequest,
  readSort,
  sortable,
  sortParam,
  writeFindRequest,
  type EntitySummary,
  type FindRequest,
  type Sort,
} from '../../api/instances';
import { isExpired, useSearchJob, useSearchPage, type SearchJob } from '../../api/instances/searchJob';
import { AdvancedSearchDrawer } from './AdvancedSearchDrawer';
import { cellText, columnTitle } from './columns';
import './Instances.css';

const { Title, Text } = Typography;
const PAGE_SIZE = 20;
/** The chip of the search typed in the Advanced drawer. */
const ADVANCED = 'Advanced search';

const CHIPS: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, listStyle: 'none', margin: 0, padding: 0, minWidth: 0, maxWidth: '100%' };
/** On a narrow screen the buttons go below, and the box is no wider than the page. */
const ID_SEARCH: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, maxWidth: '100%' };
/** A chip is no wider than its row: a long value is cut short, and its tooltip has it whole. */
const CHIP: React.CSSProperties = { display: 'inline-flex', minWidth: 0, maxWidth: '100%' };
const CHIP_BODY: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, maxWidth: '100%' };
const CHIP_TEXT: React.CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

/**
 * What the history entry keeps besides the search: the page of the result shown, from 0, the job that
 * found it, once done, and the sort it was found with. Back from an opened entity comes to that page of
 * that result. The job was found with the sort next to it: the two are written together.
 */
function entryOf(state: unknown): { page: number; job?: string; sort?: Sort } {
  const entry = typeof state === 'object' && state !== null ? (state as Record<string, unknown>) : {};
  const page = typeof entry.page === 'number' && Number.isSafeInteger(entry.page) && entry.page > 0 ? entry.page : 0;
  return { page, job: typeof entry.job === 'string' && entry.job !== '' ? entry.job : undefined, sort: readSort(entry.sort) };
}

/** The history entry of a search: the search as exact text, the page shown, the job once done, and the sort. */
function entryState(find: FindRequest, page: number, job?: string, sort?: Sort): { find: string; page: number; job?: string; sort?: string } {
  return { ...writeFindRequest(find), page, ...(job ? { job } : {}), ...(sort ? { sort: sortParam(sort) } : {}) };
}

/** The address without the page of the plain list: a search has its pages in the history entry. */
function withoutPage(search: string): string {
  const params = new URLSearchParams(search);
  params.delete('page');
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}

const ORDER = { asc: 'ascend', desc: 'descend' } as const;

/** Where the focus goes once removed chips are gone: the chip in place of the removed one, or the one before. */
interface ChipFocus {
  chips: number;
  index: number;
}

/**
 * One condition, with the button that removes it. The tooltip shows the whole text on hover and while the
 * button has the focus; a screen reader reads a typed search with the button, as its description.
 */
function Chip({ text, whole, onRemove }: { text: string; whole: string; onRemove(): void }) {
  const wholeId = useId();
  const described = whole !== text;
  return (
    <li style={CHIP}>
      <Tooltip title={whole} trigger={['hover', 'focus']}>
        <span style={CHIP_BODY}>
          <code style={CHIP_TEXT}>{text}</code>
          <Button
            size="small"
            type="text"
            data-remove=""
            icon={<CloseOutlined />}
            aria-label={`Remove ${text}`}
            aria-describedby={described ? wholeId : undefined}
            onClick={onRemove}
          />
        </span>
      </Tooltip>
      {described && <span id={wholeId} hidden>{whole}</span>}
    </li>
  );
}

const timeCell = (value: string | undefined) => (value ? <LocalTime value={value} /> : null);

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

/**
 * The pages of a result: First, Previous, Next, Last, and a page number with Enter. A button that is off says
 * so with aria-disabled, so that it keeps the focus once it has taken the person to the end.
 */
function ResultPages({ page, pages, onPage }: { page: number; pages: number; onPage(page: number): void }) {
  const { token } = theme.useToken();
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState(false);
  const problemId = useId();
  // Inline, so that hovering changes nothing either.
  const offLook: React.CSSProperties = {
    color: token.colorTextDisabled,
    background: token.colorBgContainerDisabled,
    borderColor: token.colorBorder,
    boxShadow: 'none',
    cursor: 'not-allowed',
  };
  // Moving elsewhere leaves a wrong page number behind.
  const move = (to: number) => {
    setTyped('');
    setWrong(false);
    onPage(to);
  };
  const step = (label: string, to: number, off: boolean) => (
    // A button that is off does not ripple when pressed.
    <ConfigProvider wave={{ disabled: off }}>
      <Button aria-disabled={off || undefined} style={off ? offLook : undefined} onClick={() => !off && move(to)}>
        {label}
      </Button>
    </ConfigProvider>
  );
  const go = () => {
    const n = /^\s*[0-9]+\s*$/.test(typed) ? Number(typed) : NaN;
    if (!(n >= 1 && n <= pages)) {
      setWrong(true);
      return;
    }
    move(n - 1);
  };
  return (
    <nav aria-label="Pages of the result">
      <Space wrap>
        {step('First', 0, page <= 0)}
        {step('Previous', page - 1, page <= 0)}
        <span>{`Page ${page + 1} of ${pages}`}</span>
        {step('Next', page + 1, page >= pages - 1)}
        {step('Last', pages - 1, page >= pages - 1)}
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          Go to page
          <Input
            inputMode="numeric"
            value={typed}
            status={wrong ? 'error' : undefined}
            aria-invalid={wrong || undefined}
            aria-describedby={wrong ? problemId : undefined}
            style={{ width: 72 }}
            onChange={(e) => {
              setTyped(e.target.value);
              setWrong(false);
            }}
            onPressEnter={go}
          />
        </label>
      </Space>
      {wrong && (
        <div id={problemId} role="alert">
          <Text type="danger">{`Enter a page from 1 to ${pages}.`}</Text>
        </div>
      )}
    </nav>
  );
}

/**
 * The height of the table's body: the box less the table's header, measured again when either changes
 * size. Once the body has a height, antd puts the header in a table of its own: that one is measured then.
 */
function useBodyHeight(box: HTMLDivElement | null): number | undefined {
  const [heights, setHeights] = useState({ box: 0, head: 0 });
  const head = useCallback(
    () => box?.querySelector<HTMLElement>('.ant-table-header') ?? box?.querySelector<HTMLElement>('thead') ?? null,
    [box],
  );
  const measure = useCallback(() => {
    if (!box) return;
    const next = { box: box.clientHeight, head: head()?.offsetHeight ?? 0 };
    setHeights((before) => (before.box === next.box && before.head === next.head ? before : next));
  }, [box, head]);
  // Not measured (no layout): the table is not held to a height.
  const height = heights.box > 0 ? Math.max(80, heights.box - heights.head) : undefined;
  const split = height !== undefined;
  useLayoutEffect(() => {
    if (!box) return undefined;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    const header = head();
    if (header) observer.observe(header);
    return () => observer.disconnect();
  }, [box, head, measure, split]);
  return height;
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

  // A search with conditions lives in the history entry, never in the address: it holds values. So does a
  // sort: cyoda-go sorts only a search, so the plain list, sorted, is a search with no condition, of every
  // entity.
  const stored = useMemo(() => readFindRequest(location.state), [location.state]);
  const entry = useMemo(() => entryOf(location.state), [location.state]);
  const find: FindRequest | undefined =
    stored && modelRef && sameModel(stored.modelRef, modelRef) && (stored.conditions.length > 0 || entry.sort) ? stored : undefined;
  const sorted = find ? entry.sort : undefined;
  const sorts = useMemo(() => (sorted ? [sortParam(sorted)] : []), [sorted]);
  // No condition is the empty AND group, which every entity meets.
  const condition = useMemo(() => find && allOf(find.conditions.map((c) => c.condition)), [find]);
  const searchKey = find && JSON.stringify([find.modelRef, condition, sorts]);

  // Cancel stops the search that runs: the job hook cancels a search it no longer gets.
  const [cancelledKey, setCancelledKey] = useState<string>();
  const cancelled = searchKey !== undefined && cancelledKey === searchKey;
  const job = useSearchJob(
    cancelled ? undefined : find?.modelRef,
    cancelled ? undefined : condition,
    cancelled ? undefined : entry.job,
    cancelled ? undefined : sorts,
  );
  // The page kept in the entry; a search found anew may have fewer.
  const pages = Math.max(1, Math.ceil((job.total ?? 0) / PAGE_SIZE));
  const resultPage = job.state === 'done' ? Math.min(entry.page, pages - 1) : entry.page;
  const found = useSearchPage(job, resultPage, PAGE_SIZE);

  const query = useQuery({
    queryKey: ['instances', 'list', modelRef, page, filteredIds],
    // URL `page` is 1-indexed for humans; the API of cyoda-go is 0-indexed.
    queryFn: () => filteredIds
      ? getInstancesGateway().list(modelRef!, { entityIds: filteredIds })
      : getInstancesGateway().list(modelRef!, { pageSize: PAGE_SIZE, pageNumber: page - 1 }),
    enabled: modelRef !== null && find === undefined,
  });

  /**
   * Puts the search in this history entry, or takes it out: reload and Back keep what it has now. A new
   * search starts at its first page, and keeps the sort unless it is given another (null: none). No
   * condition and no sort is the plain list.
   */
  const setFind = (
    next: FindRequest | undefined,
    { page = 0, job: jobId, sort = sorted }: { page?: number; job?: string; sort?: Sort | null } = {},
  ) => {
    const state = next && (next.conditions.length > 0 || sort) ? entryState(next, page, jobId, sort ?? undefined) : null;
    navigate({ pathname: location.pathname, search: withoutPage(location.search) }, { replace: true, state });
  };

  // A sort starts the search again, from its first page.
  const setSort = (next: Sort | null) => {
    if (!modelRef) return;
    setFind(find ?? { modelRef, conditions: [], columns: [] }, { sort: next });
  };

  // A done search keeps its job in the entry, to be taken up on the way Back.
  const doneJob = find && job.state === 'done' ? job.jobId : undefined;
  useEffect(() => {
    if (find && doneJob && entry.job !== doneJob) {
      navigate(
        { pathname: location.pathname, search: location.search },
        { replace: true, state: entryState(find, entry.page, doneJob, sorted) },
      );
    }
  }, [find, doneJob, entry, sorted, navigate, location.pathname, location.search]);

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
      setIdsError(`Too many IDs (${ids.length}). Refine to ≤100 or use Advanced search.`);
      setFilteredIds(null);
      return;
    }
    setIdsError(null);
    setFilteredIds(ids.length > 0 ? ids : null);
    // Ids are searched instead of the conditions; no ids leave them.
    if (find && ids.length > 0) setFind(undefined);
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

  // A removed chip hands the focus on to the one now in its place, or to the one before, or, after the
  // last, to the id search. It waits for the removal to show: other renders may come first.
  const chipList = useRef<HTMLUListElement>(null);
  const idInput = useRef<InputRef>(null);
  const statusLine = useRef<HTMLDivElement>(null);
  const chipFocus = useRef<ChipFocus>();
  const chipsShown = find?.conditions.length ?? 0;
  useLayoutEffect(() => {
    const target = chipFocus.current;
    if (target === undefined || target.chips !== chipsShown) return;
    chipFocus.current = undefined;
    const buttons = chipList.current?.querySelectorAll<HTMLElement>('[data-remove]');
    if (buttons && buttons.length > 0) buttons[Math.min(target.index, buttons.length - 1)].focus();
    else idInput.current?.focus();
  });

  const removeCondition = (index: number) => {
    if (!find) return;
    const conditions = find.conditions.filter((_, i) => i !== index);
    chipFocus.current = { chips: conditions.length, index };
    setFind({ ...find, conditions });
  };

  // The drawer gives the focus back to the button that opened it, however it closes.
  const advancedButton = useRef<HTMLButtonElement>(null);
  const drawerWasOpen = useRef(false);
  useEffect(() => {
    if (drawerWasOpen.current && !drawerOpen) advancedButton.current?.focus();
    drawerWasOpen.current = drawerOpen;
  }, [drawerOpen]);

  // Cancel and Search again give way to another control: the focus goes to the line that says what happens.
  const cancel = () => {
    setCancelledKey(searchKey);
    statusLine.current?.focus();
  };
  const searchAgain = () => {
    if (cancelled) setCancelledKey(undefined);
    else job.again();
    statusLine.current?.focus();
  };
  // Try again goes once the page is read: then the focus goes to the status line too, unless it is elsewhere.
  const readAgain = (event: React.MouseEvent<HTMLElement>) => {
    const button = event.currentTarget;
    void found.refetch().then((result) => {
      if (result.isError) return;
      const active = document.activeElement;
      if (active === null || active === button || active === document.body) statusLine.current?.focus();
    });
  };

  // The id names the entity, and the entity names its model. From a result, the entity gets this entry's
  // state: its Back to Instances comes to this page of this result.
  const entityPath = (id: string) => `/instances/${encodeURIComponent(id)}`;
  const opened = find ? { state: { from: entryState(find, resultPage, doneJob, sorted) } } : undefined;
  /**
   * A click anywhere on a row opens its entity, as its link does. A click with a modifier, or one that ends
   * a selection of text, does not.
   */
  const spaceSorts = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== ' ' || event.target !== event.currentTarget) return;
    event.preventDefault();
    event.currentTarget.click();
  };
  const onRow = (row: EntitySummary) => ({
    style: { cursor: 'pointer' },
    onClick: (event: React.MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if ((window.getSelection()?.toString() ?? '') !== '') return;
      navigate(entityPath(row.entityId), opened);
    },
  });

  // cyoda-go sorts by these; a search by id is not sorted. The header is the control, as antd makes it:
  // a click or Enter sorts ascending, then descending, then not. Space too, as on a button: antd reads only
  // Enter (and keeps a key handler of the column for Enter only), so Space clicks the header, and does not scroll the page.
  const sortBy = (path: string) => (filteredIds === null && sortable(path)
    ? { sorter: true, sortOrder: sorted?.path === path ? ORDER[sorted.order] : null, onHeaderCell: () => ({ onKeyDownCapture: spaceSorts }) }
    : {});

  const columns = [
    {
      title: 'Entity Id',
      key: META_SORT.entityId,
      ...sortBy(META_SORT.entityId),
      dataIndex: 'entityId',
      width: 300,
      ellipsis: true,
      // A real link: Tab and Enter open it, and a new tab opens as for any link. Its click is its own.
      render: (id: string) => (
        <Link to={entityPath(id)} state={opened?.state} onClick={(event) => event.stopPropagation()}>
          {id}
        </Link>
      ),
    },
    { title: 'Entity', dataIndex: 'entityName', width: 140, ellipsis: true },
    { title: 'State', key: META_SORT.state, ...sortBy(META_SORT.state), dataIndex: 'state', width: 120, ellipsis: true },
    // As the entity viewer shows times: in the browser's zone, UTC in the tooltip.
    {
      title: 'Created',
      key: META_SORT.creationDate,
      ...sortBy(META_SORT.creationDate),
      dataIndex: 'creationDate',
      width: 150,
      ellipsis: true,
      render: timeCell,
    },
    {
      title: 'Updated',
      key: META_SORT.lastUpdateTime,
      ...sortBy(META_SORT.lastUpdateTime),
      dataIndex: 'lastUpdateTime',
      width: 150,
      ellipsis: true,
      render: timeCell,
    },
    // The searched fields, as cyoda-go stored them.
    ...(find?.columns ?? []).map((path) => ({
      key: path,
      ...sortBy(path),
      title: columnTitle(path),
      render: (_: unknown, row: EntitySummary) => <code>{cellText(row.data, path)}</code>,
    })),
  ];

  // The table takes what is left of the window; its body scrolls inside.
  const [tableBox, setTableBox] = useState<HTMLDivElement | null>(null);
  const bodyHeight = useBodyHeight(tableBox);

  const currentValue = modelRef ? { entityName: modelRef.entityName, modelVersion: modelRef.modelVersion } : null;
  const shown = find !== undefined && !cancelled && job.state === 'done';
  // While a search runs the table stays, empty: a header that was used to sort keeps the focus.
  const running = find !== undefined && !cancelled && job.state === 'running';
  const toPage = (next: number) => find && setFind(find, { page: next, job: doneJob });
  const onTableChange = (_pages: unknown, _filters: unknown, sorter: SorterResult<EntitySummary> | SorterResult<EntitySummary>[]) => {
    const one = Array.isArray(sorter) ? sorter[0] : sorter;
    setSort(one?.order && one.columnKey !== undefined ? { path: String(one.columnKey), order: one.order === 'ascend' ? 'asc' : 'desc' } : null);
  };

  return (
    // Not antd's Space: it keys its items by their place, so a part that comes or goes would make the
    // table anew, and the focus of its header would be lost.
    <div className="app-page-fill instances-page">
      <Title level={1}>Instances</Title>
      <Space wrap>
        <ModelPicker value={currentValue} onChange={setModel} />
      </Space>
      <div style={ID_SEARCH}>
        <Input
          ref={idInput}
          placeholder="Search by id (comma-separated)"
          value={idsRaw}
          onChange={(e) => setIdsRaw(e.target.value)}
          style={{ width: 360, maxWidth: '100%' }}
        />
        <Button onClick={onIdSearch}>Search</Button>
        <Button ref={advancedButton} onClick={() => setDrawerOpen(true)}>Advanced search</Button>
      </div>
      {idsError && <Alert type="error" message={idsError} />}
      {find && (
        <>
          {find.conditions.length > 0 && (
            <ul ref={chipList} aria-label="Conditions" style={CHIPS}>
              {find.conditions.map((c, i) => (
                <Chip
                  key={`${i}:${c.text}`}
                  text={c.text}
                  // A typed search shows what it searches, as written: every digit.
                  whole={c.text === ADVANCED ? JSON.stringify(c.condition) : c.text}
                  onRemove={() => removeCondition(i)}
                />
              ))}
            </ul>
          )}
          <div role="status" ref={statusLine} tabIndex={-1}>
            <SearchState job={job} cancelled={cancelled} onCancel={cancel} onAgain={searchAgain} />
          </div>
          {/* An expired result says so in the line above. */}
          {shown && found.isError && !isExpired(found.error) && (
            <Alert
              type="error"
              message="This page could not be read."
              action={<Button size="small" onClick={readAgain}>Try again</Button>}
            />
          )}
        </>
      )}
      {(find === undefined || shown || running) && (
        <div ref={setTableBox} className="instances-page__table">
          <Table
            rowKey="entityId"
            onRow={onRow}
            onChange={onTableChange}
            dataSource={find ? (shown ? found.data?.items ?? [] : []) : query.data?.items ?? []}
            columns={columns as any}
            pagination={false}
            loading={find ? running || found.isLoading : query.isLoading}
            locale={running ? { emptyText: ' ' } : undefined}
            size="small"
            scroll={{ x: 'max-content', y: bodyHeight }}
          />
        </div>
      )}
      {shown && <ResultPages page={resultPage} pages={pages} onPage={toPage} />}
      {find === undefined && filteredIds === null && (
        <Space>
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Prev</Button>
          <span>Page {page}</span>
          <Button disabled={!(query.data?.hasMore ?? false)} onClick={() => setPage(page + 1)}>Next</Button>
        </Space>
      )}
      <AdvancedSearchDrawer
        key={drawerOpen ? 'open' : 'closed'}
        open={drawerOpen}
        initial={find?.conditions.find((c) => c.text === ADVANCED)?.condition}
        onClose={() => setDrawerOpen(false)}
        onSearch={onAdvancedSearch}
      />
    </div>
  );
};
