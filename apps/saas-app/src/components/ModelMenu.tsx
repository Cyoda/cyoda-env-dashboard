import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Button, Input, type InputRef } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import { Link, useNavigate } from 'react-router-dom';
import { modelName, MODELS, sameModel, tabAddress, type Place } from '../addresses';
import { useEntityModelList } from '../api/queries';
import type { ModelRef } from '../api/workflows/workflowDocTypes';
import { modelGroups } from './modelGroups';

/** As many names are drawn, and the present model's; the filter finds the others. */
const MOST = 100;

interface PanelProps {
  id: string;
  present?: ModelRef;
  onChoose(ref: ModelRef): void;
  onAll(): void;
}

/** The filter and the list under it. The focus stays in the filter; the keys go through the versions. */
function Panel({ id, present, onChoose, onAll }: PanelProps) {
  const { data, isError, refetch } = useEntityModelList({ afresh: true });
  const [filter, setFilter] = useState('');
  // Where the keys are; until they are used, or after typing, there is none.
  const [moved, setMoved] = useState<number>();
  const box = useRef<InputRef>(null);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => box.current?.focus({ preventScroll: true }), []);

  const groups = useMemo(() => modelGroups(data ?? [], filter), [data, filter]);
  const drawn = useMemo(() => {
    let at = 0;
    return groups.filter(({ name }, i) => i < MOST || name === present?.entityName).map(({ name, versions }) => ({
      name,
      options: versions.map((modelVersion) => ({ at: at++, ref: { entityName: name, modelVersion } })),
    }));
  }, [groups, present?.entityName]);
  const options = drawn.flatMap((group) => group.options);
  // From the model shown, or from the first one found.
  const start = filter.trim() === '' && present ? Math.max(0, options.findIndex(({ ref }) => sameModel(ref, present))) : 0;
  const active = Math.min(moved ?? start, options.length - 1);
  const optionId = (at: number) => `${id}-${at}`;

  useEffect(() => {
    list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' });
  }, [active, data]);

  const onKeyDown = (event: KeyboardEvent) => {
    const last = options.length - 1;
    if (last < 0) return;
    if (event.key === 'Enter') onChoose(options[active].ref);
    else if (event.key === 'ArrowDown') setMoved(active === last ? 0 : active + 1);
    else if (event.key === 'ArrowUp') setMoved(active === 0 ? last : active - 1);
    else if (event.key === 'Home') setMoved(0);
    else if (event.key === 'End') setMoved(last);
    else return;
    event.preventDefault();
  };

  let note: string | undefined;
  if (data === undefined) note = isError ? 'The models could not be loaded.' : 'Loading…';
  else if (data.length === 0) note = 'This environment has no models.';
  else if (groups.length === 0) note = 'No model has that name.';
  else if (groups.length > drawn.length) note = `${groups.length - drawn.length} more. Type a part of the name.`;

  return (
    <div id={id} className="model-menu__panel">
      <Input
        ref={box}
        role="combobox"
        aria-label="Filter models"
        aria-expanded
        aria-autocomplete="list"
        aria-controls={`${id}-list`}
        aria-activedescendant={active >= 0 ? optionId(active) : undefined}
        placeholder="Filter models"
        autoComplete="off"
        value={filter}
        onChange={(event) => {
          setFilter(event.target.value);
          setMoved(undefined);
        }}
        onKeyDown={onKeyDown}
      />
      <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Models" tabIndex={-1} className="model-menu__list">
        {drawn.map(({ name, options: versions }) => (
          <li key={name} role="group" aria-label={name} className="model-menu__group">
            <span className="model-menu__name" title={name} aria-hidden="true">{name}</span>
            <span role="presentation" className="model-menu__versions">
              {versions.map(({ at, ref }) => (
                <span
                  key={ref.modelVersion}
                  id={optionId(at)}
                  role="option"
                  aria-label={`${name} version ${ref.modelVersion}`}
                  aria-selected={present !== undefined && sameModel(ref, present)}
                  data-active={at === active ? '' : undefined}
                  className="model-menu__version"
                  onClick={() => onChoose(ref)}
                >
                  {ref.modelVersion}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <div role="status" className="model-menu__note">{note}</div>
      {isError && data === undefined && <Button size="small" onClick={() => void refetch()}>Try again</Button>}
      <Link to={MODELS} onClick={onAll} className="model-menu__all">All models</Link>
    </div>
  );
}

/** The model shown, and the list to choose another one from. Choosing keeps the view: workflows, or else entities. */
export function ModelMenu({ place }: { place: Place }) {
  const { model, tab } = place;
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  /** The focus goes to the button: the heading of the next page takes it from there, not from a text field. */
  const close = () => {
    button.current?.focus();
    setOpen(false);
  };
  const label = model ? modelName(model) : 'Choose a model';

  return (
    <div
      ref={root}
      className="model-menu"
      onBlur={(event) => {
        if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <Button
        ref={button}
        className="model-menu__button"
        title={label}
        aria-label={model ? `Model: ${label}` : undefined}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <span className="model-menu__label">{label}</span>
        <DownOutlined aria-hidden="true" />
      </Button>
      {open && (
        <Panel
          id={id}
          present={model}
          onAll={close}
          onChoose={(ref) => {
            close();
            navigate(tabAddress(ref, tab === 'workflows' ? 'workflows' : 'entities'));
          }}
        />
      )}
    </div>
  );
}
