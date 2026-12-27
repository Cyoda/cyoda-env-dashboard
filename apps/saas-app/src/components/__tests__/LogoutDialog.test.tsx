import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { reportUnsavedWork } from '../../auth/unsavedWork';
import { LogoutDialog } from '../LogoutDialog';
import { Unstyled } from './unstyled';

const storageMock = vi.hoisted(() => ({ clear: vi.fn() }));
vi.mock('../../api', () => ({ HelperStorage: vi.fn().mockImplementation(() => storageMock) }));
const logoutMock = vi.hoisted(() => vi.fn());
vi.mock('../../auth/session', () => ({ logout: logoutMock }));

const onClose = vi.fn();
const ui = (open: boolean) => <App><LogoutDialog open={open} onClose={onClose} /></App>;
const show = () => render(ui(true), { wrapper: Unstyled });
const click = (name: string) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  onClose.mockReset();
  storageMock.clear.mockReset();
  logoutMock.mockReset().mockResolvedValue(undefined);
  localStorage.setItem('saas-app-theme', 'light');
});

describe('LogoutDialog', () => {
  it('asks, with two ways to log out', () => {
    show();
    expect(screen.getByRole('dialog', { name: 'Log out?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log out and clear data' })).toBeInTheDocument();
    expect(screen.queryByText(/unsaved/)).toBeNull();
  });

  it('says what logging out discards, as it is when the dialog opens', () => {
    const { rerender } = render(ui(false), { wrapper: Unstyled });
    const work = { count: 1, json: false, of: 'shipment.1 e1' };
    const stops = [reportUnsavedWork(() => work), reportUnsavedWork(() => ({ ...work, count: 3 }))];
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rerender(ui(true));
    // Two pages with changes to the same entity: each once.
    expect(screen.getByText('You have 1 unsaved change to shipment.1 e1. Logging out discards it.')).toBeInTheDocument();
    expect(screen.getByText('You have 3 unsaved changes to shipment.1 e1. Logging out discards them.')).toBeInTheDocument();
    expect(errors.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false);
    errors.mockRestore();
    stops.forEach((stop) => stop());
  });

  it('logs out through the backend, and keeps what the browser holds', async () => {
    show();
    await click('Log out');
    expect(logoutMock).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(storageMock.clear).not.toHaveBeenCalled();
    expect(localStorage.getItem('saas-app-theme')).toBe('light');
  });

  it('"Log out and clear data" also clears what the browser holds', async () => {
    show();
    await click('Log out and clear data');
    await waitFor(() => expect(storageMock.clear).toHaveBeenCalled());
    expect(logoutMock).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('saas-app-theme')).toBeNull();
  });

  it('says so, and clears nothing, when logging out fails', async () => {
    logoutMock.mockRejectedValue(new Error('503'));
    show();
    await click('Log out and clear data');
    expect(await screen.findByText(/still signed in/)).toBeInTheDocument();
    expect(storageMock.clear).not.toHaveBeenCalled();
    expect(localStorage.getItem('saas-app-theme')).toBe('light');
  });
});
