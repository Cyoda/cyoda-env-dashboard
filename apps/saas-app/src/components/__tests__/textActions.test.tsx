import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { downloadText, useCopyText } from '../textActions';

describe('downloadText', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('saves the text under the name, and lets the file go once the download has started', async () => {
    vi.useFakeTimers();
    const blobs: Blob[] = [];
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => (blobs.push(blob), 'blob:x'), revokeObjectURL: revoke }));
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(`${this.download} ${this.href}`);
    });
    downloadText('Order.1.simple.json', '{"a":1.0}');
    expect(names).toEqual(['Order.1.simple.json blob:x']);
    expect(blobs[0].type).toBe('application/json');
    expect(blobs[0].size).toBe('{"a":1.0}'.length);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:x');
    vi.unstubAllGlobals();
  });
});

describe('useCopyText', () => {
  function Copy() {
    const copy = useCopyText();
    return <button type="button" onClick={() => void copy('the text')}>go</button>;
  }

  it('says that it copied, and when it could not', async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText');
    render(<App><Copy /></App>);
    await user.click(screen.getByRole('button'));
    expect(write).toHaveBeenCalledWith('the text');
    expect(await screen.findByText('Copied')).toBeInTheDocument();
    write.mockRejectedValue(new Error('no'));
    await user.click(screen.getByRole('button'));
    expect(await screen.findByText('Could not copy')).toBeInTheDocument();
  });
});
