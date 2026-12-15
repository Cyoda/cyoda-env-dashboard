import { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryConditionEditor } from './QueryConditionEditor';
import type { QueryCondition } from '../../gateways';
import { ExactNumber } from '../../gateways/exactJson';

/**
 * Wraps QueryConditionEditor with state so controlled inputs behave as they do
 * in production. The spy captures every onChange call for assertions.
 */
function Controlled({
  initialValue,
  onChangeSpy,
}: {
  initialValue: QueryCondition | undefined;
  onChangeSpy: (next: QueryCondition | undefined) => void;
}) {
  const [v, setV] = useState<QueryCondition | undefined>(initialValue);
  return (
    <QueryConditionEditor
      value={v}
      onChange={(next) => { setV(next); onChangeSpy(next); }}
    />
  );
}

describe('QueryConditionEditor — empty / simple', () => {
  it('renders an "Add criterion" button when value is undefined', () => {
    render(<QueryConditionEditor value={undefined} onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /add criterion/i })).toBeInTheDocument();
  });

  it('clicking "Add criterion" emits a default simple condition', async () => {
    const onChange = vi.fn();
    render(<Controlled initialValue={undefined} onChangeSpy={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: /add criterion/i }));
    expect(onChange).toHaveBeenCalledWith({
      type: 'simple', jsonPath: '', operation: 'EQUALS', value: '',
    });
  });

  it('renders simple-condition fields when value.type === "simple"', () => {
    render(<QueryConditionEditor
      value={{ type: 'simple', jsonPath: '$.x', operation: 'EQUALS', value: 'y' } as any}
      onChange={vi.fn()}
    />);
    expect(screen.getByDisplayValue('$.x')).toBeInTheDocument();
    expect(screen.getByDisplayValue('y')).toBeInTheDocument();
    // Helper text:
    expect(screen.getByText(/compared as a string/i)).toBeInTheDocument();
  });

  it('typing into jsonPath emits the change', async () => {
    const onChange = vi.fn();
    render(<Controlled
      initialValue={{ type: 'simple', jsonPath: '$.x', operation: 'EQUALS', value: 'y' } as any}
      onChangeSpy={onChange}
    />);
    const input = screen.getByDisplayValue('$.x');
    await userEvent.clear(input);
    await userEvent.type(input, '$.z');
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ jsonPath: '$.z' })
    );
  });

  it('"Remove criterion" emits undefined', async () => {
    const onChange = vi.fn();
    render(<Controlled
      initialValue={{ type: 'simple', jsonPath: '$.x', operation: 'EQUALS', value: 'y' } as any}
      onChangeSpy={onChange}
    />);
    await userEvent.click(screen.getByRole('button', { name: /remove criterion/i }));
    expect(onChange).toHaveBeenCalledWith(undefined);
  });
});

describe('QueryConditionEditor — group', () => {
  it('renders operator + nested children for a group', () => {
    render(<QueryConditionEditor
      value={{ type: 'group', operator: 'AND', conditions: [
        { type: 'simple', jsonPath: '$.a', operation: 'EQUALS', value: '1' },
        { type: 'simple', jsonPath: '$.b', operation: 'EQUALS', value: '2' },
      ]} as any}
      onChange={vi.fn()}
    />);
    expect(screen.getByDisplayValue('$.a')).toBeInTheDocument();
    expect(screen.getByDisplayValue('$.b')).toBeInTheDocument();
  });

  it('"+ Add condition" appends a default simple to the group', async () => {
    const onChange = vi.fn();
    render(<Controlled
      initialValue={{ type: 'group', operator: 'AND', conditions: [] } as any}
      onChangeSpy={onChange}
    />);
    await userEvent.click(screen.getByRole('button', { name: /add condition/i }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'group', operator: 'AND',
      conditions: expect.arrayContaining([expect.objectContaining({ type: 'simple' })]),
    }));
  });
});

describe('QueryConditionEditor — function', () => {
  it('renders the function name and emits changes', async () => {
    const onChange = vi.fn();
    render(<Controlled
      initialValue={{ type: 'function', function: { name: 'isVip' } } as any}
      onChangeSpy={onChange}
    />);
    const input = screen.getByDisplayValue('isVip');
    await userEvent.clear(input);
    await userEvent.type(input, 'isPremium');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'function', function: expect.objectContaining({ name: 'isPremium' }),
    }));
  });
});

import { App } from 'antd';

function renderWithApp(ui: React.ReactNode) {
  return render(<App>{ui}</App>);
}

describe('QueryConditionEditor — destructive type switch', () => {
  it('switching from a non-trivial group to simple opens the confirm dialog', async () => {
    const onChange = vi.fn();
    renderWithApp(<Controlled
      initialValue={{ type: 'group', operator: 'AND', conditions: [
        { type: 'simple', jsonPath: '$.a', operation: 'EQUALS', value: '1' },
      ]} as any}
      onChangeSpy={onChange}
    />);
    // Open the type Select inside the editor's header.
    const typeSelect = screen.getByTitle('group');
    fireEvent.mouseDown(typeSelect);
    // Click the option item div (has title="simple" and the onClick handler).
    const optionItem = document.querySelector('.ant-select-item-option[title="simple"]') as HTMLElement;
    fireEvent.click(optionItem);
    // Confirm dialog should appear (AntD modal text).
    expect(await screen.findByText(/discard the nested children/i)).toBeInTheDocument();
    // Cancel — no change emitted.
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('switching from an empty group to simple does NOT open the dialog', async () => {
    const onChange = vi.fn();
    renderWithApp(<Controlled
      initialValue={{ type: 'group', operator: 'AND', conditions: [] } as any}
      onChangeSpy={onChange}
    />);
    const typeSelect = screen.getByTitle('group');
    fireEvent.mouseDown(typeSelect);
    const optionItem = document.querySelector('.ant-select-item-option[title="simple"]') as HTMLElement;
    fireEvent.click(optionItem);
    // Should have applied directly.
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ type: 'simple' }));
  });
});

describe('QueryConditionEditor on cyoda-go', () => {
  beforeEach(() => vi.stubEnv('VITE_FEATURE_FLAG_IS_CYODA_GO', 'true'));
  afterEach(() => vi.unstubAllEnvs());

  const chooseOperator = (current: string, next: string) => {
    fireEvent.mouseDown(document.querySelector(`.ant-select-selection-item[title="${current}"]`) as HTMLElement);
    fireEvent.click(document.querySelector(`.ant-select-item-option[title="${next}"]`) as HTMLElement);
  };

  it('treats a null criterion, as cyoda-go exports it, as none', () => {
    render(<QueryConditionEditor value={null as any} onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /add criterion/i })).toBeInTheDocument();
  });

  it('changes the operator under the key the condition has, and keeps the other keys', () => {
    const onChange = vi.fn();
    render(<Controlled
      initialValue={{ type: 'simple', jsonPath: '$.n', operatorType: 'EQUALS', value: new ExactNumber('1.0'), 'x-extra': 1 } as any}
      onChangeSpy={onChange}
    />);
    expect(screen.getByDisplayValue('1.0')).toBeInTheDocument();
    chooseOperator('EQUALS', 'NOT_EQUAL');
    const next = onChange.mock.lastCall![0];
    expect(Object.keys(next)).toEqual(['type', 'jsonPath', 'operatorType', 'value', 'x-extra']);
    expect(next.operatorType).toBe('NOT_EQUAL');
    expect(String(next.value)).toBe('1.0');
  });

  it('shows the two bounds of BETWEEN and changes one of them', async () => {
    const onChange = vi.fn();
    const high = new ExactNumber('12345678901234567890');
    render(<Controlled
      initialValue={{ type: 'simple', jsonPath: '$.n', operator: 'BETWEEN', value: [1, high] } as any}
      onChangeSpy={onChange}
    />);
    const from = screen.getByRole('textbox', { name: 'From' });
    expect(from).toHaveValue('1');
    expect(screen.getByRole('textbox', { name: 'To' })).toHaveValue('12345678901234567890');
    await userEvent.clear(from);
    await userEvent.type(from, '5');
    const next = onChange.mock.lastCall![0];
    expect(next.value[0]).toBe('5');
    expect(next.value[1]).toBe(high);
  });

  it('turns a value into two bounds and back when the operator needs it', () => {
    const onChange = vi.fn();
    render(<Controlled
      initialValue={{ type: 'simple', jsonPath: '$.n', operation: 'EQUALS', value: '30' } as any}
      onChangeSpy={onChange}
    />);
    chooseOperator('EQUALS', 'BETWEEN_INCLUSIVE');
    expect(onChange.mock.lastCall![0]).toEqual({ type: 'simple', jsonPath: '$.n', operation: 'BETWEEN_INCLUSIVE', value: ['30', ''] });
    chooseOperator('BETWEEN_INCLUSIVE', 'GREATER_THAN');
    expect(onChange.mock.lastCall![0]).toEqual({ type: 'simple', jsonPath: '$.n', operation: 'GREATER_THAN', value: '30' });
  });

  it('shows a lifecycle or array condition as text, and asks before replacing it', async () => {
    const onChange = vi.fn();
    const lifecycle = { type: 'lifecycle', field: 'state', operatorType: 'EQUALS', value: 'NEW' };
    renderWithApp(<Controlled initialValue={lifecycle as any} onChangeSpy={onChange} />);
    expect(screen.getByText(JSON.stringify(lifecycle))).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByTitle('lifecycle'));
    fireEvent.click(document.querySelector('.ant-select-item-option[title="simple"]') as HTMLElement);
    expect(await screen.findByText(/discard/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the pre-check and the settings of a function condition when its name changes', async () => {
    const onChange = vi.fn();
    const criterion = { type: 'simple', jsonPath: '$.vip', operatorType: 'EQUALS', value: true };
    render(<Controlled
      initialValue={{ type: 'function', function: { name: 'f', config: { retryPolicy: 'NONE' }, criterion } } as any}
      onChangeSpy={onChange}
    />);
    await userEvent.type(screen.getByDisplayValue('f'), 'g');
    expect(onChange.mock.lastCall![0]).toEqual({ type: 'function', function: { name: 'fg', config: { retryPolicy: 'NONE' }, criterion } });
  });
});
