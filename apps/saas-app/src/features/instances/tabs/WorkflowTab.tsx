import React, { useMemo, useState } from 'react';
import { Alert, Space, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { GraphicalStateMachine } from '../../graph/GraphicalStateMachine';
import { getWorkflowGateway, type ModelRef } from '../../../api/workflows';
import { getInstancesGateway } from '../gateway';
import { queryKeys } from '../../../api/queries';
import { workflowDocToGraphShape } from '../../graph/workflowDocToGraphShape';
import { loadPositions, savePositions } from '../../graph/positionsStorage';
import type { PositionsMap } from '../../graph/types';
import { keepsNumbers } from '../../../api/exactJson';
import { TransitionList } from '../TransitionList';
import { CANNOT_KEEP_NUMBERS } from './DetailsTab';

const { Title } = Typography;

export interface WorkflowTabProps {
  entityId: string;
  modelRef: ModelRef | null;
  workflowName: string;
}

export const WorkflowTab: React.FC<WorkflowTabProps> = ({ entityId, modelRef, workflowName }) => {
  const meta = useQuery({
    queryKey: ['instances', 'load', entityId],
    queryFn: () => getInstancesGateway().load(entityId),
  });
  const wf = useQuery({
    queryKey: modelRef ? queryKeys.workflowDoc(modelRef, workflowName) : ['workflowDoc', null],
    queryFn: () => getWorkflowGateway().loadWorkflow(modelRef!, workflowName),
    enabled: modelRef !== null && workflowName.length > 0,
  });

  const shape = useMemo(() => wf.data ? workflowDocToGraphShape(wf.data) : null, [wf.data]);
  const [positions, setPositions] = useState<PositionsMap | null>(() =>
    modelRef ? loadPositions(modelRef, workflowName) : null,
  );

  if (!shape || !modelRef) return <span>Loading…</span>;

  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Title level={4}>Workflow</Title>
      {keepsNumbers() ? (
        <TransitionList
          entityId={entityId}
          modelRef={modelRef}
          workflowName={workflowName}
          entityBody={meta.data?.data}
          currentState={meta.data?.meta?.state ?? ''}
          ifMatch={meta.data?.meta?.transactionId as string | undefined}
        />
      ) : (
        <Alert type="warning" message={CANNOT_KEEP_NUMBERS} showIcon />
      )}
      <GraphicalStateMachine
        workflowId={`${modelRef.entityName}/${modelRef.modelVersion}/${workflowName}`}
        transitions={shape.transitions}
        processes={shape.processes}
        criteria={shape.criteria}
        positionsMap={positions}
        onUpdatePositionsMap={(next) => {
          setPositions(next);
          savePositions(modelRef, workflowName, next);
        }}
        currentState={meta.data?.meta?.state ?? ''}
        minHeight="500px"
      />
    </Space>
  );
};
