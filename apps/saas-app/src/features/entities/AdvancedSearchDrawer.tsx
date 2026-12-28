/**
 * AdvancedSearchDrawer — JSON textarea whose search the list of entities runs in the background. Numbers keep every digit;
 * a browser that would round one refuses the search, as the entity page refuses to tick a number there.
 *
 * Spec: docs/superpowers/specs/2026-04-17-cloud-instances-design.md §3.7
 */
import React, { useId, useMemo, useRef, useState } from 'react';
import { Alert, Button, Drawer, Input, Space, Typography } from 'antd';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import { changesNumbers, keepsNumbers, parseExact } from '../../api/exactJson';
import { NUMBERS_OFF } from '../../api/instances/findRequest';
import type { QueryCondition } from '../../api/workflows/workflowDocTypes';

const { Text } = Typography;

const TEMPLATE = JSON.stringify({
  type: 'group',
  operator: 'AND',
  conditions: [
    { type: 'simple', jsonPath: '$.field', operation: 'EQUALS', value: '...' },
  ],
}, null, 2);

export interface AdvancedSearchDrawerProps {
  open: boolean;
  onClose: () => void;
  onSearch: (criterion: QueryCondition) => void;
  /** The whole search in force, shown when the drawer opens; the example when there is none. */
  initial?: QueryCondition;
  /** A search that lacks its value, shown instead, with the cursor at `at`, where the value goes. */
  draft?: { text: string; at: number };
}

export const AdvancedSearchDrawer: React.FC<AdvancedSearchDrawerProps> = ({ open, onClose, onSearch, initial, draft }) => {
  // JSON.stringify is the exact writer: an ExactNumber writes its own text, every digit.
  const [text, setText] = useState(() => draft?.text ?? (initial === undefined ? TEMPLATE : JSON.stringify(initial, null, 2)));
  const box = useRef<TextAreaRef>(null);
  const hint = useId();
  const waiting = draft !== undefined && text.trim() === draft.text;
  const parsed = useMemo(() => {
    let value: unknown;
    try {
      value = parseExact(text);
    } catch (e: any) {
      return { ok: false as const, error: `Invalid JSON: ${e.message as string}` };
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ok: false as const, error: 'A search is a JSON object.' };
    }
    if (!keepsNumbers() && changesNumbers(text)) return { ok: false as const, error: NUMBERS_OFF };
    return { ok: true as const, value: value as QueryCondition };
  }, [text]);

  return (
    <Drawer
      title="Advanced search"
      open={open}
      onClose={onClose}
      afterOpenChange={(shown) => {
        const area = box.current?.resizableTextArea?.textArea;
        if (!shown || !draft || !area) return;
        area.focus();
        area.setSelectionRange(draft.at, draft.at);
      }}
      width={720}
      footer={
        <div style={{ textAlign: 'right' }}>
          <Space>
            <Button onClick={onClose}>Cancel</Button>
            <Button type="primary" disabled={waiting || !parsed.ok} onClick={() => parsed.ok && onSearch(parsed.value)}>Search</Button>
          </Space>
        </div>
      }
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        <Text type="secondary">
          Paste a search criterion (group / simple / function / lifecycle).{' '}
          <a href="https://docs.cyoda.net/guides/query-api/" target="_blank" rel="noreferrer">Documentation</a>
        </Text>
        <Input.TextArea
          ref={box}
          aria-label="Search criterion"
          aria-describedby={waiting ? hint : undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={20}
          style={{ fontFamily: 'monospace', fontSize: 12 }}
        />
        {waiting && <Text id={hint}>Fill in the value.</Text>}
        {!waiting && !parsed.ok && <Alert type="error" message={parsed.error} />}
      </Space>
    </Drawer>
  );
};
