/** What GraphicalStateMachine draws: transitions, criteria, processes and node positions. */

export interface Transition {
  id: string;
  name: string;
  description?: string;
  workflowId?: string;
  fromState?: string;
  toState?: string;
  criteriaId?: string;
  processId?: string;
  automatic?: boolean;
  // Extended fields for graphical view
  startStateId?: string;
  endStateId?: string;
  startStateName?: string;
  endStateName?: string;
  automated?: boolean;
  persisted?: boolean;
  active?: boolean;
  criteriaIds?: string[];
  endProcessesIds?: string[];
}

export interface Criteria {
  id: string;
  name: string;
  description?: string;
  entityClassName?: string;
  condition?: Condition;
  persisted?: boolean;
}

export interface Condition {
  '@bean': string;
  operator?: 'AND' | 'OR';
  conditions?: Condition[];
  [key: string]: any;
}

export interface Process {
  id: string;
  name: string;
  description?: string;
  entityClassName?: string;
  processorClassName?: string;
  syncProcess?: boolean;
  newTransactionForAsync?: boolean;
  isTemplate?: boolean;
  parameters?: any[];
  processorId?: string;
  template?: string;
  config?: any;
  persisted?: boolean;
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
    persisted?: boolean;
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
