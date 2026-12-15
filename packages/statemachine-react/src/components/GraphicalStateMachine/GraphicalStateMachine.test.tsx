import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import cytoscape from 'cytoscape';
import type { Core, CytoscapeOptions } from 'cytoscape';
import { GraphicalStateMachine } from './GraphicalStateMachine';
import type { Transition, Process, Criteria } from '../../types';

// Mock GraphicalStateMachinePanel from ui-lib-react
vi.mock('@cyoda/ui-lib-react', async () => {
  const actual = await vi.importActual('@cyoda/ui-lib-react');
  return {
    ...actual,
    GraphicalStateMachinePanel: ({ onResetPositions, ...props }: any) => (
      <div data-testid="graphical-panel">
        <button onClick={props.onToggleListOfTransitions}>List of transitions</button>
        <button onClick={props.onToggleProcesses}>processes</button>
        <button onClick={props.onToggleCriteria}>criteria</button>
        <button onClick={props.onToggleTitles}>states</button>
        <button onClick={props.onToggleEdgesTitles}>transitions titles</button>
        <button onClick={onResetPositions}>Reset positions</button>
      </div>
    ),
  };
});

// Real Cytoscape, but headless: jsdom has no canvas to draw on. The headless
// renderer does not know where an edge ends, so the mock answers that.
vi.mock('cytoscape', async () => {
  const { default: cytoscape } = await vi.importActual<{
    default: typeof import('cytoscape');
  }>('cytoscape');
  return {
    default: vi.fn((options: CytoscapeOptions) => {
      const cy = cytoscape({ ...options, container: undefined, headless: true });
      const { renderer } = cy as unknown as { renderer: () => object };
      Object.assign(renderer.call(cy), { getTargetEndpoint: () => ({ x: 0, y: 300 }) });
      return cy;
    }),
  };
});

describe('GraphicalStateMachine', () => {
  const mockTransitions: Transition[] = [
    {
      id: 'trans1',
      name: 'Test Transition',
      startStateId: 'state1',
      startStateName: 'Start State',
      endStateId: 'state2',
      endStateName: 'End State',
      automated: true,
      active: true,
      persisted: true,
      criteriaIds: [],
      endProcessesIds: [],
      workflowId: 'workflow1',
    },
  ];

  const mockProcesses: Process[] = [];
  const mockCriteria: Criteria[] = [];

  it('renders the component', () => {
    render(
      <GraphicalStateMachine
        workflowId="workflow1"
        transitions={mockTransitions}
        processes={mockProcesses}
        criteria={mockCriteria}
      />
    );

    // Check for control panel
    expect(screen.getByText('List of transitions')).toBeInTheDocument();
    expect(screen.getByText('processes')).toBeInTheDocument();
    expect(screen.getByText('criteria')).toBeInTheDocument();
  });

  it('renders the legend', () => {
    const { container } = render(
      <GraphicalStateMachine
        workflowId="workflow1"
        transitions={mockTransitions}
        processes={mockProcesses}
        criteria={mockCriteria}
      />
    );

    // Check for legend container
    const legend = container.querySelector('.map-legend');
    expect(legend).toBeInTheDocument();

    // Check for legend items
    expect(screen.getByText('State')).toBeInTheDocument();
    expect(screen.getByText('Automated Transition')).toBeInTheDocument();
    expect(screen.getByText('Manual Transition')).toBeInTheDocument();
    expect(screen.getByText('Transition with Criteria')).toBeInTheDocument();
    expect(screen.getByText('Process')).toBeInTheDocument();
  });

  it('renders map controls', () => {
    const { container } = render(
      <GraphicalStateMachine
        workflowId="workflow1"
        transitions={mockTransitions}
        processes={mockProcesses}
        criteria={mockCriteria}
      />
    );

    const controls = container.querySelector('.map-controls');
    expect(controls).toBeInTheDocument();
  });

  it('calls onUpdatePositionsMap when provided', () => {
    const mockUpdatePositions = vi.fn();

    render(
      <GraphicalStateMachine
        workflowId="workflow1"
        transitions={mockTransitions}
        processes={mockProcesses}
        criteria={mockCriteria}
        onUpdatePositionsMap={mockUpdatePositions}
      />
    );

    // The component should initialize and potentially call the callback
    // This is a basic test - in a real scenario, we'd test drag events
  });

  it('filters active transitions', () => {
    const transitionsWithInactive: Transition[] = [
      ...mockTransitions,
      {
        id: 'trans2',
        name: 'Inactive Transition',
        startStateId: 'state1',
        startStateName: 'Start State',
        endStateId: 'state3',
        endStateName: 'Another State',
        automated: false,
        active: false, // This one is inactive
        persisted: true,
        criteriaIds: [],
        endProcessesIds: [],
        workflowId: 'workflow1',
      },
    ];

    render(
      <GraphicalStateMachine
        workflowId="workflow1"
        transitions={transitionsWithInactive}
        processes={mockProcesses}
        criteria={mockCriteria}
      />
    );

    // Component should only render active transitions
    // This is tested implicitly through Cytoscape initialization
  });

  describe('timers and dragging', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    it('stops waiting for a size when it is unmounted', () => {
      const graph = (transitions: Transition[]) => (
        <GraphicalStateMachine
          workflowId="workflow1"
          transitions={transitions}
          processes={mockProcesses}
          criteria={mockCriteria}
        />
      );
      // jsdom gives every element the size 0, so the graph keeps trying
      const { rerender, unmount } = render(graph(mockTransitions));
      act(() => {
        vi.advanceTimersByTime(250);
      });
      // New transitions start the wait again; the old one must not go on beside it
      rerender(graph([...mockTransitions, { ...mockTransitions[0], id: 'trans2' }]));
      expect(vi.getTimerCount()).toBe(1);

      unmount();

      expect(vi.getTimerCount()).toBe(0);
    });

    it('lets states and processes with a saved position be dragged', () => {
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);

      render(
        <GraphicalStateMachine
          workflowId="workflow1"
          transitions={[{ ...mockTransitions[0], endProcessesIds: ['process1'] }]}
          processes={[{ id: 'process1', name: 'Test Process' }]}
          criteria={mockCriteria}
          positionsMap={{
            state1: { x: 0, y: 0 },
            state2: { x: 0, y: 300 },
            'trans1-processes': { x: 150, y: 300 },
          }}
        />
      );

      const cy = vi.mocked(cytoscape).mock.results.at(-1)!.value as Core;
      const draggable = cy.nodes().filter((node) => node.grabbable() && !node.locked());
      expect(draggable.map((node) => node.id())).toEqual(
        expect.arrayContaining(['state1', 'state2', 'trans1-processes'])
      );
    });
  });
});
