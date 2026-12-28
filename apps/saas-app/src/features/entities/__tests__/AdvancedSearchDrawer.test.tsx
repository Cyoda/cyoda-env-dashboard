import React from 'react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { NUMBERS_OFF } from '../../../api/instances/findRequest';
import { ExactNumber, parseExact } from '../../../api/exactJson';
import { draftOf } from '../../../api/instances';
import { AdvancedSearchDrawer } from '../AdvancedSearchDrawer';
import type { QueryCondition } from '../../../api/workflows/workflowDocTypes';

const browser = vi.hoisted(() => ({ keeps: true }));
vi.mock('../../../api/exactJson', async (orig) => ({
  ...(await orig<typeof import('../../../api/exactJson')>()),
  keepsNumbers: () => browser.keeps,
}));

beforeEach(() => {
  browser.keeps = true;
});

function renderIt(props: { open: boolean; onSearch?: any; onClose?: any; initial?: QueryCondition; draft?: { text: string; at: number } }) {
  return render(
    <App>
      <AdvancedSearchDrawer
        open={props.open}
        onClose={props.onClose ?? (() => {})}
        onSearch={props.onSearch ?? (() => {})}
        initial={props.initial}
        draft={props.draft}
      />
    </App>
  );
}

describe('AdvancedSearchDrawer', () => {
  it('renders nothing when closed', () => {
    renderIt({ open: false });
    expect(screen.queryByText('Advanced search')).not.toBeInTheDocument();
  });

  it('renders the editor when open', async () => {
    renderIt({ open: true });
    expect(await screen.findByRole('dialog', { name: 'Advanced search' })).toBeInTheDocument();
  });

  it('opens with the example when there is no search', () => {
    renderIt({ open: true });
    expect(parseExact((screen.getByRole('textbox') as HTMLTextAreaElement).value)).toEqual({
      type: 'group', operator: 'AND', conditions: [{ type: 'simple', jsonPath: '$.field', operation: 'EQUALS', value: '...' }],
    });
  });

  it('opens with the search it is given, every digit, and searches it unchanged', async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    const initial = { type: 'simple', jsonPath: '$.amount', operatorType: 'EQUALS', value: new ExactNumber('12345678901234567890') };
    renderIt({ open: true, onSearch, initial });
    const text = (screen.getByRole('textbox') as HTMLTextAreaElement).value;
    expect(text).toBe(JSON.stringify(initial, null, 2));
    expect(text).toContain('"value": 12345678901234567890');
    await user.click(screen.getByRole('button', { name: /^Search$/ }));
    expect(JSON.stringify(onSearch.mock.calls[0][0])).toBe(JSON.stringify(initial));
  });

  it('Search click with valid JSON calls onSearch with parsed value', async () => {
    const onSearch = vi.fn();
    renderIt({ open: true, onSearch });
    const textarea = screen.getByRole('textbox');
    await userEvent.clear(textarea);
    await userEvent.type(textarea, '{{"type":"simple"}');
    await userEvent.click(screen.getByRole('button', { name: /^Search$/ }));
    expect(onSearch).toHaveBeenCalledWith({ type: 'simple' });
  });

  it('Search button is disabled and error shown when JSON parse fails', async () => {
    renderIt({ open: true });
    const textarea = screen.getByRole('textbox');
    await userEvent.clear(textarea);
    await userEvent.type(textarea, 'not-json');
    expect(await screen.findByText(/Invalid JSON/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Search$/ })).toBeDisabled();
  });

  it('keeps every digit of a number', async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    renderIt({ open: true, onSearch });
    const textarea = screen.getByRole('textbox');
    await user.clear(textarea);
    await user.click(textarea);
    await user.paste('{"type":"simple","jsonPath":"$.amount","operatorType":"EQUALS","value":12345678901234567890}');
    await user.click(screen.getByRole('button', { name: /^Search$/ }));
    expect(JSON.stringify(onSearch.mock.calls[0][0])).toContain('"value":12345678901234567890');
  });

  it('takes only an object', async () => {
    const user = userEvent.setup();
    renderIt({ open: true });
    const textarea = screen.getByRole('textbox');
    await user.clear(textarea);
    await user.click(textarea);
    await user.paste('[1]');
    expect(await screen.findByText('A search is a JSON object.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Search$/ })).toBeDisabled();
  });

  it('waits for the value of a field: the cursor is where it goes, and Search is off until it is there', async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    const draft = draftOf({ path: '$.n', types: ['INTEGER'] });
    renderIt({ open: true, onSearch, draft });
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(box).toHaveValue(draft.text);
    await waitFor(() => expect(box).toHaveFocus());
    expect([box.selectionStart, box.selectionEnd]).toEqual([draft.at, draft.at]);
    expect(screen.getByRole('button', { name: /^Search$/ })).toBeDisabled();
    expect(screen.getByText('Fill in the value.')).toBeInTheDocument();
    expect(screen.queryByText(/Invalid JSON/)).toBeNull();
    await user.keyboard('5');
    expect(screen.queryByText('Fill in the value.')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Search$/ }));
    expect(onSearch).toHaveBeenCalledWith({
      type: 'group', operator: 'AND', conditions: [{ type: 'simple', jsonPath: '$.n', operatorType: 'EQUALS', value: 5 }],
    });
    await user.clear(box);
    await user.type(box, 'x');
    expect(screen.getByText(/Invalid JSON/)).toBeInTheDocument();
  });

  it('does not search for an empty text either, as long as nobody typed it', async () => {
    const draft = draftOf({ path: '$.s', types: ['STRING'] });
    renderIt({ open: true, draft });
    expect(screen.getByRole('button', { name: /^Search$/ })).toBeDisabled();
    expect(screen.getByText('Fill in the value.')).toBeInTheDocument();
    const box = screen.getByRole('textbox', { name: 'Search criterion' });
    expect(box).toHaveAccessibleDescription('Fill in the value.');
    // A new line at the end is no value.
    fireEvent.change(box, { target: { value: `${draft.text}\n` } });
    expect(screen.getByRole('button', { name: /^Search$/ })).toBeDisabled();
    // A blank in the quotes is one.
    fireEvent.change(box, { target: { value: `${draft.text.slice(0, draft.at)} ${draft.text.slice(draft.at)}` } });
    expect(screen.getByRole('button', { name: /^Search$/ })).toBeEnabled();
    expect(box).not.toHaveAccessibleDescription();
  });

  describe('in a browser that cannot keep every digit', () => {
    beforeEach(() => {
      browser.keeps = false;
    });

    it.each([['12345678901234567890'], ['532.50']])('refuses %s, with the reason the entity page gives', async (number) => {
      const user = userEvent.setup();
      const onSearch = vi.fn();
      renderIt({ open: true, onSearch });
      const textarea = screen.getByRole('textbox');
      await user.clear(textarea);
      await user.click(textarea);
      await user.paste(`{"type":"simple","jsonPath":"$.amount","operatorType":"EQUALS","value":${number}}`);
      expect(await screen.findByText(NUMBERS_OFF)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Search$/ })).toBeDisabled();
      await user.click(screen.getByRole('button', { name: /^Search$/ }));
      expect(onSearch).not.toHaveBeenCalled();
    });

    it('still runs a search whose numbers stay as written', async () => {
      const user = userEvent.setup();
      const onSearch = vi.fn();
      renderIt({ open: true, onSearch });
      const textarea = screen.getByRole('textbox');
      await user.clear(textarea);
      await user.click(textarea);
      await user.paste('{"type":"group","operator":"AND","conditions":[{"type":"simple","jsonPath":"$.n","operatorType":"EQUALS","value":7},{"type":"simple","jsonPath":"$.code","operatorType":"EQUALS","value":"1.0"}]}');
      expect(screen.queryByText(NUMBERS_OFF)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^Search$/ }));
      expect(onSearch).toHaveBeenCalledTimes(1);
    });
  });
});
