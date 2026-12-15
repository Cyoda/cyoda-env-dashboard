/**
 * Tests for useStatemachine hooks
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { useWorkflowsList, useWorkflowDoc, useEntityModelList } from './useStatemachine';
import { getWorkflowGateway } from '../gateways';
import { makeMockGateway } from '../gateways/__test_utils__/mockGateway';
import { getEntityModelList } from '@cyoda/http-api-react';

vi.mock('../gateways', async () => {
  const actual = await vi.importActual<any>('../gateways');
  return {
    ...actual,
    getWorkflowGateway: vi.fn(),
  };
});

vi.mock('@cyoda/http-api-react', async () => {
  const actual = await vi.importActual<any>('@cyoda/http-api-react');
  return {
    ...actual,
    getEntityModelList: vi.fn(),
  };
});

describe('useStatemachine hooks', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });
  });

  afterEach(() => {
    queryClient.clear();
    vi.clearAllMocks();
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  describe('useWorkflowsList', () => {
    it('should fetch workflows list', async () => {
      const summaries = [
        {
          name: 'Test Workflow',
          initialState: 's',
          active: true,
        },
      ];
      const listWorkflows = vi.fn().mockResolvedValue(summaries);
      vi.mocked(getWorkflowGateway).mockReturnValue(makeMockGateway({ listWorkflows }));

      const { result } = renderHook(() => useWorkflowsList(), { wrapper });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(result.current.data).toEqual(summaries);
    });

    it('should fetch workflows list with model ref filter', async () => {
      const summaries = [
        {
          name: 'Test Workflow',
          initialState: 's',
          active: true,
        },
      ];
      const listWorkflows = vi.fn().mockResolvedValue(summaries);
      vi.mocked(getWorkflowGateway).mockReturnValue(makeMockGateway({ listWorkflows }));

      const modelRef = { entityName: 'Customer', modelVersion: 1 };
      const { result } = renderHook(
        () => useWorkflowsList(modelRef),
        { wrapper }
      );

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(listWorkflows).toHaveBeenCalledWith(modelRef);
    });
  });

  describe('useWorkflowsList — gateway-backed', () => {
    it('calls gateway.listWorkflows with the provided modelRef and returns the result', async () => {
      const summaries = [{ name: 'A', initialState: 's', active: true }];
      const listWorkflows = vi.fn().mockResolvedValue(summaries);
      vi.mocked(getWorkflowGateway).mockReturnValue(makeMockGateway({ listWorkflows }));

      const modelRef = { entityName: 'Customer', modelVersion: 1 };
      const { result } = renderHook(() => useWorkflowsList(modelRef), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(listWorkflows).toHaveBeenCalledWith(modelRef);
      expect(result.current.data).toEqual(summaries);
    });

    it('passes null modelRef through to the gateway', async () => {
      const listWorkflows = vi.fn().mockResolvedValue([]);
      vi.mocked(getWorkflowGateway).mockReturnValue(makeMockGateway({ listWorkflows }));

      const { result } = renderHook(() => useWorkflowsList(null), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(listWorkflows).toHaveBeenCalledWith(null);
    });
  });

  describe('useWorkflowDoc', () => {
    it('calls gateway.loadWorkflow with modelRef + name', async () => {
      const doc = { version: '1.0', name: 'X', initialState: 's', states: {} };
      const loadWorkflow = vi.fn().mockResolvedValue(doc);
      vi.mocked(getWorkflowGateway).mockReturnValue(makeMockGateway({ loadWorkflow }));

      const modelRef = { entityName: 'Customer', modelVersion: 1 };
      const { result } = renderHook(() => useWorkflowDoc(modelRef, 'X'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(loadWorkflow).toHaveBeenCalledWith(modelRef, 'X');
      expect(result.current.data).toEqual(doc);
    });

    it('does not run when name is empty', () => {
      const loadWorkflow = vi.fn();
      vi.mocked(getWorkflowGateway).mockReturnValue(makeMockGateway({ loadWorkflow }));

      renderHook(() => useWorkflowDoc({ entityName: 'X', modelVersion: 1 }, ''), { wrapper });

      expect(loadWorkflow).not.toHaveBeenCalled();
    });
  });

  describe('useEntityModelList', () => {
    it('calls getEntityModelList and returns the data', async () => {
      const items = [
        { id: 'a', modelName: 'Customer', modelVersion: 1, currentState: 'LOCKED' },
      ];
      vi.mocked(getEntityModelList).mockResolvedValue({
        data: items,
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {} as any,
      });

      const { result } = renderHook(() => useEntityModelList(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(getEntityModelList).toHaveBeenCalledTimes(1);
      expect(result.current.data).toEqual(items);
    });
  });
});

