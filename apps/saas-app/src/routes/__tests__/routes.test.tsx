import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Outlet } from 'react-router-dom';

vi.mock('../../components/AppLayout', () => ({ AppLayout: () => <Outlet /> }));
vi.mock('../../pages/Login', () => ({ default: () => <div>login page</div> }));
vi.mock('../../monaco', () => ({}));
vi.mock('../../features', () => {
  const Workflows = () => <div>workflows screen</div>;
  const WorkflowReadOnly = () => <div>workflow screen</div>;
  const Instances = () => <div>instances screen</div>;
  const InstanceDetail = ({ dataTab }: { dataTab?: React.ReactNode }) => (
    <div>
      instance detail screen
      {dataTab}
    </div>
  );
  const EntityPage = (p: { entityId: string; modelRef?: { entityName: string; modelVersion: number }; embedded: boolean }) => (
    <div>
      {`entity page ${p.entityId}, ${p.modelRef ? `${p.modelRef.entityName}.${p.modelRef.modelVersion}` : 'model from the entity'}${p.embedded ? ', embedded' : ''}`}
    </div>
  );
  return { Workflows, WorkflowReadOnly, Instances, InstanceDetail, EntityPage };
});

import { AppRoutes } from '../index';

const at = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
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
    ['/workflow/Order/1/new', 'workflow screen'],
    ['/workflow/Order/1/main', 'workflow screen'],
    ['/instances', 'instances screen'],
    ['/instances/abc', /instance detail screen/],
    ['/login', 'login page'],
  ])('keeps %s', async (path, text) => {
    at(path);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('puts the viewer into the entity screen as its data tab', async () => {
    at('/instances/abc?entityName=Order&modelVersion=2&workflowName=wf');
    expect(await screen.findByText('entity page abc, Order.2, embedded')).toBeInTheDocument();
  });

  it.each([
    '/instances/abc',
    '/instances/abc?entityName=Order',
    '/instances/abc?entityName=Order&modelVersion=x',
    '/instances/abc?modelVersion=2',
  ])('lets the viewer take the model from the entity on %s', async (path) => {
    at(path);
    expect(await screen.findByText('entity page abc, model from the entity, embedded')).toBeInTheDocument();
  });
});
