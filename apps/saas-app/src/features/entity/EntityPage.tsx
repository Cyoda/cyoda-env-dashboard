import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { App, Button, theme, Typography, type InputRef } from 'antd';
import type { ModelRef } from '../../api/workflows/workflowDocTypes';
import { formatJson, kindOf, type Json } from './lib/json';
import { inDialog, inHiddenTab, inTextField } from './lib/keys';
import { formatPath, getAt, parsePath, type Path } from './lib/path';
import { ancestorIds, copyText, hasFieldHistory, visibleRows, type Row } from './lib/rows';
import { findInEntity, parentsOf, type Found } from './lib/search';
import { markOf, type Mark } from './lib/versions';
import { SidePanel } from './side/SidePanel';
import { Timeline, type TimelineLayout } from './timeline/Timeline';
import { Tree } from './tree/Tree';
import { Header } from './Header';
import { Notice } from './Notice';
import { PathBack, SearchLine, Toolbar } from './Toolbar';
import { useEntity, useVersion, useVersionData } from './useEntity';
import { useViewState } from './useViewState';
import './EntityPage.css';

const CodeView = lazy(() => import('../../components/CodeView').then((m) => ({ default: m.CodeView })));

const NO_MODEL = 'The model of this entity could not be loaded, so the fields it does not have are unknown.';
const NONE: ReadonlySet<string> = new Set();
const NOTHING: Found = { here: [], outside: 0, unset: 0 };

export interface EntityPageProps {
  entityId: string;
  /** From the link; without it the model named by the entity is used. */
  modelRef?: ModelRef;
  /** Shown as a tab of another screen, without a header of its own. */
  embedded: boolean;
}

/** The set with the ids added; the same set when it has them all already. */
function withAll(set: ReadonlySet<string>, more: Iterable<string>): ReadonlySet<string> {
  let out: Set<string> | undefined;
  for (const id of more) {
    if (set.has(id)) continue;
    out ??= new Set(set);
    out.add(id);
  }
  return out ?? set;
}

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

/**
 * One entity: its data as a tree or as JSON, with search, the versions in
 * the address and the notices about what is shown. The address holds the
 * version, the field, the view and the part open alone; never a value.
 */
export function EntityPage({ entityId, modelRef, embedded }: EntityPageProps) {
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const [view, setView] = useViewState();
  const entity = useEntity(entityId, modelRef);
  const { latest, versions, deleted } = entity;

  // The version shown: the one in the address, if it exists, else the latest.
  const latestTx = latest.data?.meta?.transactionId;
  const asked = view.version !== undefined && view.version !== latestTx ? view.version : undefined;
  const listed = versions.length > 0 ? versions.some((v) => v.transactionId === asked) : undefined;
  const other = useVersion(entityId, asked !== undefined && listed !== false ? asked : undefined);
  const missingVersion = asked !== undefined && (listed === false || other.isError);
  const envelope = asked !== undefined && !missingVersion ? other.data : latest.data;
  const shownTx = envelope?.meta?.transactionId;
  const earlier = asked !== undefined && !missingVersion && envelope !== undefined && latestTx !== undefined;
  const data = useMemo<Json | undefined>(() => (envelope ? ((envelope.data ?? {}) as Json) : undefined), [envelope]);

  const model = entity.model.data;
  const modelFailed = entity.model.isError || (latest.isSuccess && entity.ref === undefined);
  const [unsetWanted, setUnsetWanted] = useState(false);
  const showUnset = unsetWanted && model !== undefined;

  // The part open alone, when the shown version has it.
  const root = useMemo<Path>(() => {
    const path = view.alone === undefined ? undefined : parsePath(view.alone);
    if (!path || data === undefined) return [];
    const at = getAt(data, path);
    return at !== undefined && (kindOf(at) === 'object' || kindOf(at) === 'list') ? path : [];
  }, [view.alone, data]);
  const part = useMemo(() => (data === undefined ? undefined : getAt(data, root)), [data, root]);

  const [open, setOpen] = useState<ReadonlySet<string>>(NONE);
  const [selected, setSelected] = useState<string | undefined>(view.field);

  // Search. Typing stays quick: the tree follows the deferred text.
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const q = deferred.trim();
  const [hit, setHit] = useState(-1);
  const [only, setOnly] = useState(false);
  const [jsonHits, setJsonHits] = useState(0);
  const found = useMemo(
    () => (data === undefined || q === '' ? NOTHING : findInEntity(q, { data, model, root, open: NONE, showUnset })),
    [q, data, model, root, showUnset],
  );

  // A new query opens what it needs, once: a later Collapse all wins until the query changes.
  const searched = useRef('');
  useEffect(() => {
    if (q === searched.current) return;
    searched.current = q;
    setHit(-1);
    if (found.here.length > 0) setOpen((now) => withAll(now, parentsOf(found.here)));
  }, [q, found]);

  // The field in the address is selected and shown.
  useEffect(() => {
    setSelected(view.field);
    if (view.field !== undefined) setOpen((now) => withAll(now, ancestorIds(view.field!)));
  }, [view.field]);

  const tree = view.view === 'tree';
  const onlyIds = useMemo(
    () => (only && tree && q !== '' ? new Set(found.here) : undefined),
    [only, tree, q, found],
  );
  const shownOpen = useMemo(() => (onlyIds ? withAll(open, parentsOf(found.here)) : open), [onlyIds, open, found]);
  const rows = useMemo(
    () => (data === undefined ? [] : visibleRows({ data, model, root, open: shownOpen, showUnset, only: onlyIds })),
    [data, model, root, shownOpen, showUnset, onlyIds],
  );

  // Every place of the shown version, set or in the model: tells whether the field in the address exists.
  const places = useMemo(() => {
    if (view.field === undefined || data === undefined) return undefined;
    return new Map(visibleRows({ data, model, root: [], open: NONE, openAll: true, showUnset: true }).map((r) => [r.id, r]));
  }, [view.field, data, model]);
  const missingField =
    view.field !== undefined && places && !entity.model.isLoading && !places.has(view.field) ? view.field : undefined;
  const selectedRow = view.field === undefined ? undefined : places?.get(view.field);

  // One loader of the versions' data for the page: the side panel's history and the timeline's marks.
  const markRow = hasFieldHistory(selectedRow) ? selectedRow : undefined;
  const history = useVersionData(entityId, versions, markRow !== undefined);
  const markPath = markRow?.path;
  const marks = useMemo(() => {
    if (markPath === undefined) return undefined;
    const out = new Map<string, Mark>();
    versions.forEach((v, i) => {
      if (v.kind !== 'deleted' && v.transactionId !== undefined) out.set(v.transactionId, markOf(versions, history.loaded, i, markPath));
    });
    return out;
  }, [markPath, versions, history.loaded]);
  const timelineVersions = useMemo(() => versions.filter((v) => v.kind !== 'deleted'), [versions]);
  const [timelineLayout, setTimelineLayout] = useState<TimelineLayout>();

  // Focus goes somewhere sensible when the control that had it goes away.
  const searchRef = useRef<InputRef>(null);
  const dataRef = useRef<HTMLDivElement>(null);
  const [focusTo, setFocusTo] = useState<'search' | 'data'>();
  useEffect(() => {
    if (focusTo === 'search') searchRef.current?.focus();
    else if (focusTo === 'data') dataRef.current?.querySelector<HTMLElement>('[role="tree"], .cm-content')?.focus();
    if (focusTo) setFocusTo(undefined);
  }, [focusTo]);

  // `/` goes to the search, unless the focus is in a text field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      if (inTextField(event.target)) return;
      const input = searchRef.current?.input;
      if (!input || inHiddenTab(input)) return;
      event.preventDefault();
      input.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Escape clears the selected field, unless the focus is in a text field or a dialog.
  const fieldSelected = view.field !== undefined;
  useEffect(() => {
    if (!fieldSelected) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (inTextField(event.target) || inDialog(event.target)) return;
      // Not in a tab that is hidden.
      if (inHiddenTab(dataRef.current)) return;
      setSelected(undefined);
      setView({ field: undefined }, 'replace');
      setFocusTo('data');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [fieldSelected, setView]);

  const copy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        void message.success('Copied');
      } catch {
        void message.error('Could not copy');
      }
    },
    [message],
  );

  // A row chosen by pointer is a new place in the history; moving the active row by key only replaces it.
  const onSelect = useCallback(
    (id: string, how: 'pointer' | 'keyboard') => {
      setSelected(id);
      setView({ field: id }, how === 'keyboard' ? 'replace' : 'push');
    },
    [setView],
  );
  const onToggle = useCallback(
    (id: string) =>
      setOpen((now) => {
        const next = new Set(now);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  // The side panel chooses a field, or none: the whole entity.
  const onPick = useCallback(
    (id?: string) => {
      if (id !== undefined) {
        onSelect(id, 'pointer');
        return;
      }
      setSelected(undefined);
      setView({ field: undefined }, 'replace');
      setFocusTo('data');
    },
    [onSelect, setView],
  );
  // Choosing a version is a new place in the history; the latest one has no version in the address.
  const onOpenVersion = useCallback(
    (transactionId: string) => setView({ version: transactionId === latestTx ? undefined : transactionId }),
    [setView, latestTx],
  );
  const onCopy = useCallback((row: Row, what: 'value' | 'path') => void copy(copyText(row, what)), [copy]);
  const onOpenAlone = useCallback((row: Row) => setView({ alone: formatPath(row.path) }), [setView]);

  const count = tree ? found.here.length : jsonHits;
  const step = (direction: 1 | -1) => {
    if (count === 0) return;
    const next = hit < 0 || hit >= count ? (direction > 0 ? 0 : count - 1) : (hit + direction + count) % count;
    setHit(next);
    if (tree) {
      const id = found.here[next];
      setOpen((now) => withAll(now, ancestorIds(id)));
      onSelect(id, 'keyboard');
    }
  };

  const expandAll = () => {
    if (data === undefined) return;
    const all = visibleRows({ data, model, root, open: NONE, openAll: true, showUnset });
    setOpen(new Set(all.filter((r) => r.shape !== 'leaf').map((r) => r.id)));
  };

  const showUnsetMatches = () => {
    setUnsetWanted(true);
    if (data !== undefined) {
      const all = findInEntity(q, { data, model, root, open: NONE, showUnset: true });
      setOpen((now) => withAll(now, parentsOf(all.here)));
    }
    setFocusTo('search');
  };

  const showOutside = () => {
    setView({ alone: undefined });
    if (data !== undefined) {
      const all = findInEntity(q, { data, model, root: [], open: NONE, showUnset });
      setOpen((now) => withAll(now, parentsOf(all.here)));
    }
    setFocusTo('search');
  };

  const openLevel = (path: Path) => {
    setView({ alone: path.length === 0 ? undefined : formatPath(path) });
    if (path.length === 0) setFocusTo('data');
  };

  const jsonText = useMemo(() => (!tree && part !== undefined ? formatJson(part) : ''), [tree, part]);

  let body: React.ReactNode;
  if (data !== undefined) {
    body = tree ? (
      <Tree
        rows={rows}
        typed={model !== undefined}
        selected={selected}
        query={q}
        onSelect={onSelect}
        onToggle={onToggle}
        onCopy={onCopy}
        onOpenAlone={onOpenAlone}
      />
    ) : (
      <Suspense fallback={<Typography.Text className="entity-page__wait">Loading…</Typography.Text>}>
        <CodeView
          text={jsonText}
          label={root.length === 0 ? 'JSON of the entity' : `JSON of ${formatPath(root)}`}
          query={q}
          hit={hit}
          onHits={setJsonHits}
        />
      </Suspense>
    );
  } else if (latest.isError) {
    const status = statusOf(latest.error);
    body = (
      <div className="entity-page__wait">
        {status === 404 || status === 403 ? (
          <Typography.Text>There is no entity with this id, or you may not see it.</Typography.Text>
        ) : (
          <>
            <Typography.Text>The entity could not be loaded.</Typography.Text>{' '}
            <Button size="small" onClick={() => void latest.refetch()}>
              Try again
            </Button>
          </>
        )}
      </div>
    );
  } else {
    body = <Typography.Text className="entity-page__wait">Loading…</Typography.Text>;
  }

  const colours = {
    '--entity-page-line': token.colorBorderSecondary,
    '--entity-page-sub': token.colorTextSecondary,
    '--entity-page-radius': `${token.borderRadius}px`,
    '--entity-page-mono': token.fontFamilyCode,
  } as CSSProperties;

  return (
    <div className="entity-page" style={colours}>
      {!embedded && (
        <Header
          entityId={entityId}
          modelRef={entity.ref}
          state={envelope?.meta?.state}
          deleted={deleted !== undefined}
          onCopyId={() => void copy(entityId)}
        />
      )}
      <Notice
        missingVersion={missingVersion}
        missingField={missingField}
        earlier={
          earlier
            ? {
                version: versions.find((v) => v.transactionId !== undefined && v.transactionId === shownTx),
                of: versions.filter((v) => v.kind !== 'deleted').length,
              }
            : undefined
        }
        deleted={deleted}
        onLatest={() => {
          setView({ version: undefined });
          setFocusTo('data');
        }}
      />
      <Timeline
        versions={timelineVersions}
        shown={shownTx}
        marks={marks}
        deleted={deleted}
        failed={entity.versionsFailed || entity.auditFailed}
        onRetry={entity.retryVersions}
        onOpen={onOpenVersion}
        layout={timelineLayout}
        onLayout={setTimelineLayout}
      />
      <Toolbar
        searchRef={searchRef}
        query={query}
        onQuery={setQuery}
        onStep={step}
        view={view.view}
        onView={(next) => {
          setHit(-1);
          setView({ view: next }, 'replace');
        }}
        showUnset={showUnset}
        unsetOff={model === undefined}
        unsetReason={model === undefined && modelFailed ? NO_MODEL : undefined}
        onShowUnset={() => setUnsetWanted((on) => !on)}
        onExpandAll={expandAll}
        onCollapseAll={() => setOpen(NONE)}
        onCopyJson={() => {
          if (part !== undefined) void copy(formatJson(part));
        }}
      />
      <SearchLine
        active={query.trim() !== ''}
        hit={hit}
        count={count}
        onStep={step}
        offerOnly={tree}
        only={only}
        onOnly={() => setOnly((on) => !on)}
        unset={tree ? found.unset : 0}
        onUnset={showUnsetMatches}
        outside={found.outside}
        onOutside={showOutside}
      />
      {root.length > 0 && <PathBack root={root} onOpen={openLevel} />}
      <div className="entity-page__main">
        <div ref={dataRef} className="entity-page__data">
          {body}
        </div>
        {data !== undefined && (
          <SidePanel
            row={selectedRow}
            data={data}
            model={model}
            versions={versions}
            history={history}
            onSelect={onPick}
            onOpenVersion={onOpenVersion}
            onCopy={(text) => void copy(text)}
          />
        )}
      </div>
    </div>
  );
}
