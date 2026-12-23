/**
 * TransitionList — buttons for all manual transitions available from the current state.
 *
 * Saves carry If-Match and are refused when somebody else saved. The page that owns
 * the entity body (DetailsTab via gateway.load query) passes the just-loaded body
 * so this component just fires it through. No modal-with-body-editing in v1.
 *
 * Spec: docs/superpowers/specs/2026-04-17-cloud-instances-design.md §3.8.1
 */
import React from 'react';
import { App, Button, Space, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getWorkflowGateway, type ModelRef } from '../../api/workflows';
import { getInstancesGateway } from '../../api/instances';
import { queryKeys } from '../../api/queries';
import { isStale, problemOf } from '../../api/cyodaProblem';

const { Title, Text } = Typography;

export interface TransitionListProps {
  entityId: string;
  modelRef: ModelRef | null;
  workflowName: string;
  /** The current entity body, already loaded by the parent. PUT will send this verbatim. */
  entityBody: Record<string, unknown> | undefined;
  /** Current state from entity meta — used to filter transitions. */
  currentState: string;
  /** When true, transition buttons are disabled (e.g. JSON in editor is invalid). */
  disabled?: boolean;
  /** The transactionId of the loaded entity. Without it nothing is sent. */
  ifMatch?: string;
}

export const TransitionList: React.FC<TransitionListProps> = ({ entityId, modelRef, workflowName, entityBody, currentState, disabled = false, ifMatch }) => {
  const { modal, message } = App.useApp();
  const queryClient = useQueryClient();
  const wf = useQuery({
    queryKey: modelRef ? queryKeys.workflowDoc(modelRef, workflowName) : ['workflowDoc', null],
    queryFn: () => getWorkflowGateway().loadWorkflow(modelRef!, workflowName),
    enabled: modelRef !== null && workflowName.length > 0,
  });

  const transitions = wf.data?.states?.[currentState]?.transitions ?? [];

  const invalidate = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['instances', 'load', entityId] }),
    queryClient.invalidateQueries({ queryKey: ['instances', 'changes', entityId] }),
    // The viewer reads them again; the versions it read once stay, as they never change.
    queryClient.invalidateQueries({ queryKey: ['entity', entityId, 'latest'] }),
    queryClient.invalidateQueries({ queryKey: ['entity', entityId, 'changes'] }),
    queryClient.invalidateQueries({ queryKey: ['entity', entityId, 'events'] }),
  ]);

  const showFailure = (e: unknown) => {
    if (isStale(e)) {
      modal.error({
        title: 'Somebody else saved first',
        content: 'Somebody else saved this entity after you opened it. cyoda-go refused your save, so nothing of theirs is overwritten. Copy your changes, then reload the page to see what is stored now.',
      });
    } else {
      message.error(`Failed: ${problemOf(e).detail ?? 'unknown error'}`);
    }
  };

  const onFire = (transitionName: string) => {
    modal.confirm({
      title: `Fire transition "${transitionName}"?`,
      content: `This will transition entity ${entityId} from state "${currentState}".`,
      okText: 'Fire',
      onOk: async () => {
        try {
          await getInstancesGateway().fireTransition(entityId, transitionName, entityBody ?? {}, ifMatch!);
          await invalidate();
          message.success(`Transition "${transitionName}" fired`);
        } catch (e) {
          showFailure(e);
        }
      },
    });
  };

  const onSaveLoopback = () => {
    modal.confirm({
      title: 'Fire loopback?',
      content: `Saves the entity in place (state stays "${currentState}"). An automated exit transition may then run if its criteria pass.`,
      okText: 'Fire',
      onOk: async () => {
        try {
          await getInstancesGateway().fireLoopback(entityId, entityBody ?? {}, ifMatch!);
          await invalidate();
          message.success('Loopback fired');
        } catch (e) {
          showFailure(e);
        }
      },
    });
  };

  const blocked = disabled || !ifMatch;

  if (!modelRef || !workflowName) return null;
  if (wf.isLoading) return <Text>Loading transitions…</Text>;

  return (
    <div>
      <Title level={4}>Transition Entity</Title>
      <Space wrap>
        <Button disabled={blocked} onClick={onSaveLoopback}>loopback</Button>
        {transitions.map((t: any) => (
          <Button key={t.name} disabled={blocked} onClick={() => onFire(t.name)}>{t.name}</Button>
        ))}
        {transitions.length === 0 && <Text type="secondary">No manual transitions from this state</Text>}
      </Space>
    </div>
  );
};
