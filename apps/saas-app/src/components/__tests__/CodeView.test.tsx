import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { CodeView } from '../CodeView';
import { fakeCodeLayout } from './codeLayout';

fakeCodeLayout();

// CodeMirror needs real layout: here only its text is checked; the rest is in the browser tests.
const TEXT = '{\n  "big": 12345678901234567890,\n  "name": "JFK",\n  "to": "jfk"\n}';

describe('CodeView', () => {
  it('shows the text with every digit, under its label', () => {
    render(<CodeView text={TEXT} label="JSON of the entity" />);
    const content = screen.getByRole('textbox', { name: 'JSON of the entity' });
    expect(content).toHaveTextContent('"big": 12345678901234567890');
    expect(content).toHaveTextContent('"name": "JFK"');
    expect(content).toHaveAttribute('aria-readonly', 'true');
    // One Tab stop, which also scrolls a text longer than its box by keyboard.
    expect(content).toHaveAttribute('tabindex', '0');
  });

  it('follows a new text', () => {
    const { rerender } = render(<CodeView text={TEXT} label="JSON" />);
    rerender(<CodeView text={'{\n  "other": 1\n}'} label="JSON" />);
    const content = screen.getByRole('textbox', { name: 'JSON' });
    expect(content).toHaveTextContent('"other": 1');
    expect(content).not.toHaveTextContent('big');
  });

  it('counts the matches of a query, ignoring case, and marks them', async () => {
    const onHits = vi.fn();
    const { rerender, container } = render(<CodeView text={TEXT} label="JSON" query="jfk" onHits={onHits} />);
    await waitFor(() => expect(onHits).toHaveBeenLastCalledWith(2));
    expect([...container.querySelectorAll('.cm-searchMatch')].map((m) => m.textContent)).toEqual(['JFK', 'jfk']);
    rerender(<CodeView text={TEXT} label="JSON" query="jfk" hit={1} onHits={onHits} />);
    expect(container.querySelector('.cm-searchMatch-selected')?.textContent).toBe('jfk');
    rerender(<CodeView text={TEXT} label="JSON" query="" onHits={onHits} />);
    await waitFor(() => expect(onHits).toHaveBeenLastCalledWith(0));
    expect(container.querySelector('.cm-searchMatch')).toBeNull();
  });
});
