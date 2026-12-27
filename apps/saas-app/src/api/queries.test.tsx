/**
 * Tests for the query hooks
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { useWorkflowsList, useWorkflowDoc, useEntityModelList, useModelExport } from './queries';
import { exportModel } from './models';
import { getWorkflowGateway } from './workflows';
import { makeMockGateway } from './workflows/__test_utils__/mockGateway';
import { getEntityModelList } from './index';

vi.mock('./workflows', async () => {
  const actual = await vi.importActual<any>('./workflows');
  return {
    ...actual,
    getWorkflowGateway: vi.fn(),
  };
});

vi.mock('./models', () => ({ exportModel: vi.fn() }));

vi.mock('./index', async () => {
  const actual = await vi.importActual<any>('./index');
  return {
    ...actual,
    getEntityModelList: vi.fn(),
  };
});

describe('query hooks', () => {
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

  describe('useModelExport', () => {
    const order = { entityName: 'Order', modelVersion: 1 };

    it('keeps formats and versions apart', async () => {
      vi.mocked(exportModel).mockImplementation(async (ref, format) => `${format} ${ref.modelVersion}`);
      const read = async (modelVersion: number, format: 'SIMPLE_VIEW' | 'JSON_SCHEMA') => {
        const { result } = renderHook(() => useModelExport({ ...order, modelVersion }, format), { wrapper });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        return result.current.data;
      };
      expect(await read(1, 'SIMPLE_VIEW')).toBe('SIMPLE_VIEW 1');
      expect(await read(1, 'JSON_SCHEMA')).toBe('JSON_SCHEMA 1');
      expect(await read(2, 'SIMPLE_VIEW')).toBe('SIMPLE_VIEW 2');
      expect(await read(2, 'JSON_SCHEMA')).toBe('JSON_SCHEMA 2');
    });

    it('reads again each time it shows, and has the text from before meanwhile', async () => {
      queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 300_000 } });
      vi.mocked(exportModel).mockResolvedValueOnce('old').mockResolvedValueOnce('new');
      const first = renderHook(() => useModelExport(order, 'SIMPLE_VIEW'), { wrapper });
      await waitFor(() => expect(first.result.current.data).toBe('old'));
      first.unmount();
      const second = renderHook(() => useModelExport(order, 'SIMPLE_VIEW'), { wrapper });
      expect(second.result.current.data).toBe('old');
      await waitFor(() => expect(second.result.current.data).toBe('new'));
    });
  });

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

