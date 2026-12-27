import { useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react';
import { Button, Select, theme } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import type { FindRequest } from '../../../api/instances';
import type { ModelRef } from '../../../api/workflows/workflowDocTypes';
import { conditionOf, findRequestOf, inList, looseLists, pickGroups, pickKey, pickText, stateText, type Pick } from '../lib/conditions';
import { useMatchCount, type MatchCount } from './useMatchCount';
import './tray.css';

export interface SearchTrayProps {
  picks: Pick[];
  /** Picks taken from another version than the one shown. */
  elsewhere: ReadonlySet<Pick>;
  /** The entity's own model. */
  modelRef?: ModelRef;
  /** The state of the shown version, offered as a condition. */
  shownState?: string;
  /** The state condition, when added. */
  state?: string;
  onState(state: string | undefined): void;
  /** For the picks of one chip: they read the same. */
  onList(picks: Pick[], list: Pick['list']): void;
  onRemove(picks: Pick[]): void;
  onClear(): void;
  onShow(request: FindRequest): void;
}

const WHERE = [
  { value: 'any', label: 'in any element' },
  { value: 'position', label: 'at this position' },
];

function countText(count: MatchCount): string {
  if (count.state === 'counting') return 'Counting…';
  if (count.state === 'unknown') return 'The number is not known.';
  const n = count.count.toLocaleString('en-GB');
  return count.count === 1 ? `${n} entity matches` : `${n} entities match`;
}

/**
 * The ticked values as conditions, the number of entities that meet them all, and the way to see them in
 * the list of entities. A condition may be removed; inside a list it holds in any element or at this position only.
 */
export function SearchTray(props: SearchTrayProps) {
  const { picks, elsewhere, modelRef, shownState, state, onState, onList, onRemove, onClear, onShow } = props;
  const { token } = theme.useToken();
  const condition = useMemo(() => conditionOf(picks, state), [picks, state]);
  const count = useMatchCount(modelRef, condition);
  const loose = useMemo(() => looseLists(picks), [picks]);
  const groups = useMemo(() => pickGroups(picks), [picks]);

  // A removed condition hands the focus on to the one now in its place, or to the one before. The state,
  // once added, takes it from the button that added it, which goes.
  const ref = useRef<HTMLElement>(null);
  const focusNext = useRef<number>();
  const focusState = useRef(false);
  useLayoutEffect(() => {
    if (focusState.current) {
      // Once: a state that did not come does not take the focus later.
      focusState.current = false;
      if (state !== undefined) {
        ref.current?.querySelector<HTMLElement>('[data-state]')?.focus();
        return;
      }
    }
    const at = focusNext.current;
    if (at === undefined) return;
    focusNext.current = undefined;
    const buttons = ref.current?.querySelectorAll<HTMLElement>('[data-remove]');
    if (!buttons || buttons.length === 0) return;
    buttons[Math.min(at, buttons.length - 1)].focus();
  });
  const remove = (at: number, run: () => void) => {
    focusNext.current = at;
    run();
  };

  const colours = {
    '--entity-tray-bg': `var(--refine-bg-elevated, ${token.colorBgContainer})`,
    '--entity-tray-line': token.colorBorderSecondary,
    '--entity-tray-chip': token.colorFillQuaternary,
    '--entity-tray-sub': token.colorTextSecondary,
    '--entity-tray-radius': `${token.borderRadius}px`,
    '--entity-tray-mono': token.fontFamilyCode,
  } as CSSProperties;

  return (
    <section ref={ref} className="entity-tray" style={colours} aria-label="Find entities">
      <ul className="entity-tray__chips" aria-label="Conditions">
        {groups.map((group, i) => {
          const pick = group[0];
          const text = pickText(pick);
          const from = group.find((p) => elsewhere.has(p));
          return (
            <li key={pickKey(pick.path)} className="entity-tray__chip">
              <code title={text}>{text}</code>
              {from && (
                <span className="entity-tray__sub">
                  {from.fromVersion > 0 ? `from version ${from.fromVersion}` : 'from another version'}
                </span>
              )}
              {inList(pick) && (
                <Select
                  size="small"
                  aria-label="Where in the list"
                  value={pick.list}
                  options={WHERE}
                  popupMatchSelectWidth={false}
                  onChange={(list: Pick['list']) => onList(group, list)}
                />
              )}
              <Button
                size="small"
                type="text"
                data-remove=""
                icon={<CloseOutlined />}
                aria-label={`Remove ${text}`}
                title="Remove"
                onClick={() => remove(i, () => onRemove(group))}
              />
            </li>
          );
        })}
        {state !== undefined && (
          <li className="entity-tray__chip">
            <code>{stateText(state)}</code>
            <Button
              size="small"
              type="text"
              data-remove=""
              data-state=""
              icon={<CloseOutlined />}
              aria-label={`Remove ${stateText(state)}`}
              title="Remove"
              onClick={() => remove(groups.length, () => onState(undefined))}
            />
          </li>
        )}
      </ul>
      {state === undefined && shownState !== undefined && (
        <Button
          size="small"
          type="link"
          onClick={() => {
            focusState.current = true;
            onState(shownState);
          }}
        >
          {`and ${stateText(shownState)}`}
        </Button>
      )}
      <span className="entity-tray__end">
        <span role="status" className="entity-tray__count">
          {countText(count)}
        </span>
        <Button size="small" onClick={onClear}>
          Clear
        </Button>
        <Button
          size="small"
          type="primary"
          disabled={modelRef === undefined}
          onClick={() => modelRef && onShow(findRequestOf(modelRef, picks, state))}
        >
          Show them
        </Button>
      </span>
      {loose.map((list) => (
        <p key={list} className="entity-tray__note">
          {`These may be met by different elements of ${list}.`}
        </p>
      ))}
    </section>
  );
}
