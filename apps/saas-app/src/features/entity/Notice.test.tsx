import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const browser = vi.hoisted(() => ({ keeps: true }));
vi.mock('../../api/exactJson', async (orig) => ({
  ...(await orig<typeof import('../../api/exactJson')>()),
  keepsNumbers: () => browser.keeps,
}));

import { Notice } from './Notice';

const NUMBERS =
  'This browser cannot show numbers with many digits exactly: long numbers may be rounded, and a change of digits alone (1.0 to 1) is not seen when versions are compared.';
const onLatest = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  browser.keeps = true;
});

describe('Notice', () => {
  it('says what a save just did', () => {
    render(<Notice missingVersion={false} saved="Saved as version 9. The model is unchanged." onLatest={onLatest} />);
    expect(screen.getByRole('status')).toHaveTextContent('Saved as version 9. The model is unchanged.');
  });

  it('warns when the browser cannot keep long numbers exact', () => {
    browser.keeps = false;
    render(<Notice missingVersion={false} onLatest={onLatest} />);
    expect(screen.getByRole('status')).toHaveTextContent(NUMBERS);
  });

  it('says nothing about numbers when the browser keeps them', () => {
    render(<Notice missingVersion={false} onLatest={onLatest} />);
    expect(screen.queryByText(NUMBERS)).toBeNull();
  });

  it('says which version could not be loaded, and tries again', async () => {
    const onRetryVersion = vi.fn();
    const { rerender } = render(
      <Notice missingVersion={false} failedVersion={{ number: 3 }} onRetryVersion={onRetryVersion} onLatest={onLatest} />,
    );
    expect(screen.getByText('Version 3 could not be loaded. This is the latest one.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetryVersion).toHaveBeenCalled();
    rerender(<Notice missingVersion={false} failedVersion={{}} onRetryVersion={onRetryVersion} onLatest={onLatest} />);
    expect(screen.getByText('The version in this link could not be loaded. This is the latest one.')).toBeInTheDocument();
  });

  it('says which version is loading, and which part does not exist', () => {
    render(<Notice missingVersion={false} loadingVersion={{ number: 1 }} missingPart="$.gone" onLatest={onLatest} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading version 1…');
    expect(screen.getByRole('status')).toHaveTextContent('The part $.gone does not exist in this version. This is the whole entity.');
  });
});
