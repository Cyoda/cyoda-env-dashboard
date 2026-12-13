import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Outlet } from 'react-router-dom';

vi.mock('../../components/AppLayout', () => ({ AppLayout: () => <Outlet /> }));
vi.mock('../../pages/Login', () => ({ default: () => <div>login page</div> }));
vi.mock('../../monaco', () => ({}));
vi.mock('@cyoda/statemachine-react', () => {
  const Workflows = () => <div>workflows screen</div>;
  const WorkflowEditorCloud = () => <div>workflow editor screen</div>;
  const Instances = () => <div>instances screen</div>;
  const InstanceDetail = () => <div>instance detail screen</div>;
  return { Workflows, WorkflowEditorCloud, Instances, InstanceDetail };
});

import { AppRoutes } from '../index';

const at = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AppRoutes />
    </MemoryRouter>,
  );

describe('routes', () => {
  it.each([
    '/reporting/reports',
    '/tasks',
    '/processing-ui',
    '/entity-viewer',
    '/trino',
    '/workflow/new',
    '/state/1',
    '/',
  ])('sends %s to Workflows', async (path) => {
    at(path);
    expect(await screen.findByText('workflows screen')).toBeInTheDocument();
  });

  it.each([
    ['/workflows', 'workflows screen'],
    ['/workflow/Order/1/new', 'workflow editor screen'],
    ['/workflow/Order/1/main', 'workflow editor screen'],
    ['/instances', 'instances screen'],
    ['/instances/abc', 'instance detail screen'],
    ['/login', 'login page'],
  ])('keeps %s', async (path, text) => {
    at(path);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });
});
