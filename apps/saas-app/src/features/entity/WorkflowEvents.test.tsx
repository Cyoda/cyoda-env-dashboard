import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { WorkflowEvents } from './WorkflowEvents';
import { getInstancesGateway } from '../../api/instances';
import { Unstyled } from '../../components/__tests__/unstyled';

vi.mock('../../api/instances', async () => {
  const actual = await vi.importActual<any>('../../api/instances');
  return { ...actual, getInstancesGateway: vi.fn() };
});

function renderIt(props: { open: boolean; entityId: string; transactionId?: string; versionName?: string }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={client}>
        <WorkflowEvents {...props} onClose={() => {}} />
      </QueryClientProvider>
    </App>,
    { wrapper: Unstyled },
  );
}

describe('WorkflowEvents', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders audit event rows when loaded', async () => {
    vi.mocked(getInstancesGateway).mockReturnValue({
      loadAuditEvents: vi.fn().mockResolvedValue({
        items: [
          {
            auditEventType: 'StateMachine',
            severity: 'INFO',
            utcTime: '2026-04-11T00:43:33.886Z',
            transactionId: 'tx-audit-1',
            actor: { name: 'USER_EXTERNAL|x' },
            state: 'SIGNED',
            eventType: 'FINISHED',
            details: 'State machine finished',
          },
        ],
        hasNext: false,
      }),
    } as any);
    renderIt({ open: true, entityId: 'eid' });
    await waitFor(() => expect(screen.getByText('tx-audit-1')).toBeInTheDocument());
    expect(screen.getByText('SIGNED')).toBeInTheDocument();
    expect(screen.getByText('FINISHED')).toBeInTheDocument();
  });

  it('does not fire the query when open=false', () => {
    const loadAuditEvents = vi.fn();
    vi.mocked(getInstancesGateway).mockReturnValue({ loadAuditEvents } as any);
    renderIt({ open: false, entityId: 'eid' });
    expect(loadAuditEvents).not.toHaveBeenCalled();
  });

  it('asks for the state machine events only, not the data changes', async () => {
    const loadAuditEvents = vi.fn().mockResolvedValue({ items: [], hasNext: false });
    vi.mocked(getInstancesGateway).mockReturnValue({ loadAuditEvents } as unknown as ReturnType<typeof getInstancesGateway>);
    renderIt({ open: true, entityId: 'eid' });
    await waitFor(() => expect(loadAuditEvents).toHaveBeenCalledTimes(1));
    expect(loadAuditEvents.mock.calls[0][1]).toMatchObject({ eventType: 'StateMachine' });
  });

  it('loads the next page from where the first ended, and shows the events of both', async () => {
    const event = (eventId: string, eventType: string) => ({
      auditEventType: 'StateMachine', eventId, eventType, severity: 'INFO',
      utcTime: '2026-04-11T00:43:33.886Z', transactionId: 'tx-1', state: 'NEW',
    });
    const loadAuditEvents = vi.fn()
      .mockResolvedValueOnce({ items: [event('e1', 'STATE_MACHINE_START')], hasNext: true, nextCursor: 'after-e1' })
      .mockResolvedValueOnce({ items: [event('e2', 'STATE_MACHINE_FINISH')], hasNext: false });
    vi.mocked(getInstancesGateway).mockReturnValue({ loadAuditEvents } as unknown as ReturnType<typeof getInstancesGateway>);
    renderIt({ open: true, entityId: 'eid' });

    expect(await screen.findByText('STATE_MACHINE_START')).toBeInTheDocument();
    expect(loadAuditEvents.mock.calls[0][1].cursor).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('STATE_MACHINE_FINISH')).toBeInTheDocument();
    expect(screen.getByText('STATE_MACHINE_START')).toBeInTheDocument();
    expect(loadAuditEvents).toHaveBeenCalledTimes(2);
    expect(loadAuditEvents.mock.calls[1][0]).toBe('eid');
    expect(loadAuditEvents.mock.calls[1][1]).toMatchObject({ cursor: 'after-e1', eventType: 'StateMachine' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument());
  });

  const event = (eventId: string, eventType: string) => ({
    auditEventType: 'StateMachine', eventId, eventType, severity: 'INFO',
    utcTime: '2026-04-11T00:43:33.886Z', transactionId: 'tx-1', state: 'NEW',
  });

  it('says in the window when the next page cannot be loaded, and keeps the events it has', async () => {
    const loadAuditEvents = vi.fn()
      .mockResolvedValueOnce({ items: [event('e1', 'STATE_MACHINE_START')], hasNext: true, nextCursor: 'after-e1' })
      .mockRejectedValueOnce(new Error('Network Error'));
    vi.mocked(getInstancesGateway).mockReturnValue({ loadAuditEvents } as unknown as ReturnType<typeof getInstancesGateway>);
    renderIt({ open: true, entityId: 'eid' });
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('The events could not be loaded: Network Error')).toBeInTheDocument();
    expect(within(dialog).getByText('STATE_MACHINE_START')).toBeInTheDocument();
  });

  it('says in the window when the events cannot be loaded at all', async () => {
    const loadAuditEvents = vi.fn().mockRejectedValue(new Error('Request failed with status code 500'));
    vi.mocked(getInstancesGateway).mockReturnValue({ loadAuditEvents } as unknown as ReturnType<typeof getInstancesGateway>);
    renderIt({ open: true, entityId: 'eid' });
    expect(await within(screen.getByRole('dialog')).findByText('The events could not be loaded: Request failed with status code 500')).toBeInTheDocument();
  });

  it('says how many events it has loaded, whatever the page size of the table', async () => {
    const items = Array.from({ length: 12 }, (_, i) => event(`e${i}`, `EVENT_${i}`));
    const loadAuditEvents = vi.fn().mockResolvedValue({ items, hasNext: false });
    vi.mocked(getInstancesGateway).mockReturnValue({ loadAuditEvents } as unknown as ReturnType<typeof getInstancesGateway>);
    renderIt({ open: true, entityId: 'eid' });
    expect(await screen.findByText('12 events')).toBeInTheDocument();
  });

  it('renders a severity selector, named', () => {
    vi.mocked(getInstancesGateway).mockReturnValue({
      loadAuditEvents: vi.fn().mockReturnValue(new Promise(() => {})),
    } as any);
    renderIt({ open: true, entityId: 'eid' });
    expect(screen.getByText('Severity:')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Severity' })).toBeInTheDocument();
  });

  // cyoda-go answers events of exactly the severity asked for: DEBUG alone hides the INFO ones.
  it('asks for events of every severity at first, and for one when it is chosen', async () => {
    const loadAuditEvents = vi.fn().mockResolvedValue({ items: [], hasNext: false });
    vi.mocked(getInstancesGateway).mockReturnValue({ loadAuditEvents } as any);
    renderIt({ open: true, entityId: 'eid' });

    await waitFor(() => expect(loadAuditEvents).toHaveBeenCalledTimes(1));
    expect(loadAuditEvents.mock.calls[0][1]).not.toHaveProperty('severity');
    expect(screen.getByText('Severity:')).toBeInTheDocument();

    fireEvent.mouseDown(document.querySelector('.ant-select-selection-item[title="All"]') as HTMLElement);
    fireEvent.click(document.querySelector('.ant-select-item-option[title="INFO"]') as HTMLElement);
    await waitFor(() => expect(loadAuditEvents).toHaveBeenCalledTimes(2));
    expect(loadAuditEvents.mock.calls[1][1]).toMatchObject({ severity: 'INFO' });
  });
  it('says that cyoda-go keeps the events of few failed attempts', () => {
    vi.mocked(getInstancesGateway).mockReturnValue({ loadAuditEvents: vi.fn().mockReturnValue(new Promise(() => {})) } as unknown as ReturnType<typeof getInstancesGateway>);
    renderIt({ open: true, entityId: 'eid' });
    expect(within(screen.getByRole('dialog')).getByText('cyoda-go does not keep the events of most failed attempts.')).toBeInTheDocument();
  });

  it('shows the events of the version, and of the whole entity when switched', async () => {
    const loadAuditEvents = vi.fn().mockResolvedValue({ items: [], hasNext: false });
    vi.mocked(getInstancesGateway).mockReturnValue({ loadAuditEvents } as unknown as ReturnType<typeof getInstancesGateway>);
    renderIt({ open: true, entityId: 'eid', transactionId: 'tx-5', versionName: 'version 5' });
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleName('Workflow events of version 5');
    await waitFor(() => expect(loadAuditEvents).toHaveBeenCalledTimes(1));
    expect(loadAuditEvents.mock.calls[0][1]).toMatchObject({ transactionId: 'tx-5' });
    expect(within(dialog).getByRole('radio', { name: 'This version' })).toBeChecked();

    fireEvent.click(within(dialog).getByRole('radio', { name: 'The whole entity' }));
    await waitFor(() => expect(loadAuditEvents).toHaveBeenCalledTimes(2));
    expect(loadAuditEvents.mock.calls[1][1].transactionId).toBeUndefined();
    expect(dialog).toHaveAccessibleName('Workflow events of the whole entity');
  });

  it('has no switch without a version', () => {
    vi.mocked(getInstancesGateway).mockReturnValue({ loadAuditEvents: vi.fn().mockResolvedValue({ items: [], hasNext: false }) } as unknown as ReturnType<typeof getInstancesGateway>);
    renderIt({ open: true, entityId: 'eid' });
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Workflow events of the whole entity');
    expect(screen.queryByRole('radio', { name: 'This version' })).toBeNull();
  });
});
