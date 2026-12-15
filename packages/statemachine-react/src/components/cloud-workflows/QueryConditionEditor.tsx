/**
 * Recursive editor for cloud QueryCondition values (simple / group / function).
 * Spec: docs/superpowers/specs/2026-04-17-cloud-workflow-editor-design.md §3.6
 *
 * This task (Task 9) implements the empty + simple branches. Group + function
 * land in Tasks 10 + 11; type-switch confirm in Task 12.
 */
import React from 'react';
import { App, Button, Input, Select, Space, Typography } from 'antd';
import { HelperFeatureFlags } from '@cyoda/http-api-react';
import type { QueryCondition } from '../../gateways';
import {
  CASE_INSENSITIVE_OPS,
  COMPARISON_OPS,
  OPERATOR_KEYS,
  PATTERN_OPS,
  PRESENCE_OPS,
  RANGE_OPS,
  STRING_OPS,
} from './conditionCatalog';

const { Text } = Typography;

export interface QueryConditionEditorProps {
  value: QueryCondition | undefined;
  onChange: (next: QueryCondition | undefined) => void;
}

// RANGE_OPS are omitted outside cyoda-go: BETWEEN needs a [low, high] array
// operand, which the single text input below cannot produce.
const toOptions = (ops: string[]) => ops.map((v) => ({ value: v, label: v }));
const OPERATION_OPTIONS = [
  { label: 'Comparison', options: toOptions(COMPARISON_OPS) },
  { label: 'String', options: toOptions(STRING_OPS) },
  { label: 'Case-insensitive', options: toOptions(CASE_INSENSITIVE_OPS) },
  { label: 'Pattern', options: toOptions(PATTERN_OPS) },
  { label: 'Presence', options: toOptions(PRESENCE_OPS) },
];
const CYODA_GO_OPERATION_OPTIONS = [
  OPERATION_OPTIONS[0],
  { label: 'Range', options: toOptions(RANGE_OPS) },
  ...OPERATION_OPTIONS.slice(1),
];

/** Condition types the form edits; others are shown as text (cyoda-go). */
const EDITED_TYPES = ['simple', 'group', 'function'];

function isDestructiveSwitch(from: any, _toType: string): boolean {
  if (from.type === 'group' && (from.conditions?.length ?? 0) > 0) return true;
  if (from.type === 'function' && (from.function?.config || from.function?.criterion)) return true;
  if (HelperFeatureFlags.isCyodaGo() && !EDITED_TYPES.includes(from.type)) return true;
  return false;
}

/**
 * cyoda-go reads the operator from `operatorType`, `operator` or `operation`,
 * and refuses a clause that has two of them, so an edit keeps the one there is.
 */
const operatorKey = (c: any): string => OPERATOR_KEYS.find((k) => k in c) ?? 'operation';

const text = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

/** The value for another operator: two bounds for a range, one value otherwise. */
function valueFor(op: string, value: unknown): unknown {
  if (RANGE_OPS.includes(op)) return Array.isArray(value) ? value : [value ?? '', ''];
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? (PRESENCE_OPS.includes(op) ? value : '');
}

function blankFor(toType: string): QueryCondition {
  if (toType === 'simple') return { type: 'simple', jsonPath: '', operation: 'EQUALS', value: '' } as any;
  if (toType === 'group') return { type: 'group', operator: 'AND', conditions: [] } as any;
  return { type: 'function', function: { name: '' } } as any;
}

export const QueryConditionEditor: React.FC<QueryConditionEditorProps> = ({ value, onChange }) => {
  const { modal } = App.useApp();
  const go = HelperFeatureFlags.isCyodaGo();

  if (value === undefined || (go && value === null)) {
    return (
      <Button onClick={() => onChange({ type: 'simple', jsonPath: '', operation: 'EQUALS', value: '' } as any)}>
        + Add criterion
      </Button>
    );
  }

  const t = (value as any).type;
  const opKey = go ? operatorKey(value) : 'operation';
  const op = (value as any)[opKey];
  const range = go && RANGE_OPS.includes(op);
  const setBound = (i: number, bound: string) => {
    const bounds = Array.isArray((value as any).value) ? [...(value as any).value] : ['', ''];
    bounds[i] = bound;
    onChange({ ...(value as any), value: bounds });
  };

  const handleTypeChange = (toType: string) => {
    if (toType === t) return;
    if (isDestructiveSwitch(value, toType)) {
      modal.confirm({
        title: 'Switch condition type',
        content: 'Switching the condition type will discard the nested children. Continue?',
        okText: 'Switch',
        cancelText: 'Cancel',
        onOk: () => onChange(blankFor(toType)),
      });
    } else {
      onChange(blankFor(toType));
    }
  };
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Space>
        <Text strong>Type:</Text>
        <Select
          style={{ width: 120 }}
          value={t}
          onChange={handleTypeChange}
          options={[
            ...EDITED_TYPES.map((v) => ({ value: v, label: v })),
            ...(go && !EDITED_TYPES.includes(t) ? [{ value: t, label: t }] : []),
          ]}
        />
        <Button size="small" onClick={() => onChange(undefined)}>Remove criterion</Button>
      </Space>
      {t === 'simple' && (
        <Space direction="vertical" style={{ width: '100%' }}>
          <Input
            placeholder="JSONPath e.g. $.field"
            value={(value as any).jsonPath ?? ''}
            onChange={(e) => onChange({ ...(value as any), jsonPath: e.target.value })}
          />
          <Select
            style={{ width: 240 }}
            value={op}
            onChange={(next) => onChange(go
              ? { ...(value as any), [opKey]: next, value: valueFor(next, (value as any).value) }
              : { ...(value as any), operation: next })}
            options={go ? CYODA_GO_OPERATION_OPTIONS : OPERATION_OPTIONS}
          />
          {range ? (
            <Space>
              <Input aria-label="From" placeholder="From" value={text((value as any).value?.[0])} onChange={(e) => setBound(0, e.target.value)} />
              <Input aria-label="To" placeholder="To" value={text((value as any).value?.[1])} onChange={(e) => setBound(1, e.target.value)} />
            </Space>
          ) : (
            <Input
              placeholder="Value"
              value={go ? text((value as any).value) : (value as any).value ?? ''}
              onChange={(e) => onChange({ ...(value as any), value: e.target.value })}
            />
          )}
          <Text type="secondary" style={{ fontSize: 12 }}>
            {HelperFeatureFlags.isCyodaGo()
              ? 'Parsed against the field\'s declared type, so "30" matches a numeric field. Paths start with $. (e.g. $.amount, $.tags[*]).'
              : 'Compared as a string. For typed comparisons (numeric, boolean), use a function condition.'}
          </Text>
        </Space>
      )}
      {t === 'group' && (
        <Space direction="vertical" style={{ width: '100%' }}>
          <Select
            style={{ width: 120 }}
            value={(value as any).operator}
            onChange={(op) => onChange({ ...(value as any), operator: op })}
            options={[{ value: 'AND', label: 'AND' }, { value: 'OR', label: 'OR' }, { value: 'NOT', label: 'NOT' }]}
          />
          {((value as any).conditions ?? []).map((c: QueryCondition, i: number) => (
            <div key={i} style={{ paddingLeft: 16, borderLeft: '2px solid #eee' }}>
              <QueryConditionEditor
                value={c}
                onChange={(next) => {
                  const arr = [...((value as any).conditions ?? [])];
                  if (next === undefined) arr.splice(i, 1);
                  else arr[i] = next;
                  onChange({ ...(value as any), conditions: arr });
                }}
              />
            </div>
          ))}
          <Button onClick={() => onChange({
            ...(value as any),
            conditions: [...((value as any).conditions ?? []), { type: 'simple', jsonPath: '', operation: 'EQUALS', value: '' }],
          })}>
            + Add condition
          </Button>
        </Space>
      )}
      {go && !EDITED_TYPES.includes(t) && (
        <Space direction="vertical" style={{ width: '100%' }}>
          <Text code>{JSON.stringify(value)}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            A {t} condition is saved as it is and cannot be changed here; the Config view shows it in the whole workflow.
          </Text>
        </Space>
      )}
      {t === 'function' && (
        <Space direction="vertical" style={{ width: '100%' }}>
          <Input
            placeholder="Function name"
            value={(value as any).function?.name ?? ''}
            onChange={(e) => onChange({
              ...(value as any),
              function: { ...((value as any).function ?? {}), name: e.target.value },
            })}
          />
          <Text type="secondary" style={{ fontSize: 12 }}>
            Optional: nested criterion (cheap pre-check) and config fields are inferred from
            the existing value structure. To add them, edit the workflow JSON externally for now.
          </Text>
        </Space>
      )}
    </Space>
  );
};
