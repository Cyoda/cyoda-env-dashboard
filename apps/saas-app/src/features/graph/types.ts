/** What GraphicalStateMachine draws: transitions, criteria, processes and node positions. */

export interface Transition {
  id: string;
  name: string;
  startStateId?: string;
  endStateId?: string;
  startStateName?: string;
  endStateName?: string;
  automated?: boolean;
  active?: boolean;
  criteriaIds?: string[];
  endProcessesIds?: string[];
}

export interface Criteria {
  id: string;
  name: string;
}

export interface Process {
  id: string;
  name: string;
}

export interface Position {
  x: number;
  y: number;
}

export interface PositionsMap {
  [key: string]: Position;
}

export interface NodeConfig {
  data: {
    id: string;
    entityId?: string;
    title?: string;
    fullTitle?: string;
    type?: string;
    source?: string;
    target?: string;
    parent?: string;
    transitionId?: string;
  };
  classes?: string;
  position?: Position;
  locked?: boolean;
  group?: string;
  grabbable?: boolean;
  selectable?: boolean;
}
