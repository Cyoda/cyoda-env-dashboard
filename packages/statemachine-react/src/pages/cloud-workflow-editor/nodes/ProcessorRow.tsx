import React, { useContext } from 'react';
import { Form, Input, InputNumber, Select, Switch, Button } from 'antd';
import { HelperFeatureFlags } from '@cyoda/http-api-react';
import { WorkflowEditorStoreContext, useWorkflowEditorStore } from '../storeContext';

export interface ProcessorRowProps {
  stateName: string;
  transitionIndex: number;
  processorIndex: number;
}

const EXECUTION_MODES = ['SYNC', 'ASYNC_SAME_TX', 'ASYNC_NEW_TX'];
const CYODA_GO_EXECUTION_MODES = [...EXECUTION_MODES, 'COMMIT_BEFORE_DISPATCH'];

export const ProcessorRow: React.FC<ProcessorRowProps> = ({ stateName, transitionIndex, processorIndex }) => {
  const store = useContext(WorkflowEditorStoreContext)!;
  const p = useWorkflowEditorStore(
    (s) => s.current?.states[stateName]?.transitions?.[transitionIndex]?.processors?.[processorIndex],
  );
  if (!p) return null;
  const go = HelperFeatureFlags.isCyodaGo();
  const config = ((p as any).config ?? {}) as Record<string, any>;
  const update = (patch: any) => store.getState().updateProcessor(stateName, transitionIndex, processorIndex, patch);
  const updateConfig = (cfgPatch: any) => update({ config: { ...config, ...cfgPatch } });
  // cyoda-go treats an absent `idempotent` as false and exports false as absent.
  const setIdempotent = (on: boolean) => {
    const { idempotent: _idempotent, ...rest } = config;
    update({ config: on ? { ...rest, idempotent: true } : rest });
  };
  // What cyoda-go does when the setting is left out.
  const executionMode = go ? p.executionMode || 'SYNC' : p.executionMode ?? 'ASYNC_NEW_TX';
  const attachEntity = config.attachEntity ?? go;
  const externalized = p.type === 'externalized' || (go && !p.type);

  return (
    <Form layout="vertical">
      <Form.Item label="Name">
        <Input value={p.name} onChange={(e) => update({ name: e.target.value })} />
      </Form.Item>
      <Form.Item label="Execution mode">
        <Select
          style={{ width: go ? 260 : 200 }}
          value={executionMode}
          onChange={(v) => update({ executionMode: v })}
          options={(go ? CYODA_GO_EXECUTION_MODES : EXECUTION_MODES).map((m) => ({ value: m, label: m }))}
        />
      </Form.Item>
      {go && (p.executionMode === 'COMMIT_BEFORE_DISPATCH' || p.startNewTxOnDispatch !== undefined) && (
        <Form.Item label="Start a new transaction on dispatch">
          <Switch
            aria-label="Start a new transaction on dispatch"
            checked={p.startNewTxOnDispatch ?? false}
            onChange={(v) => update({ startNewTxOnDispatch: v })}
          />
        </Form.Item>
      )}
      {externalized && (
        <>
          <Form.Item label="Attach entity">
            <Switch aria-label="Attach entity" checked={attachEntity} onChange={(v) => updateConfig({ attachEntity: v })} />
          </Form.Item>
          <Form.Item label="Calculation node tags">
            <Input value={config.calculationNodesTags ?? ''} onChange={(e) => updateConfig({ calculationNodesTags: e.target.value })} />
          </Form.Item>
          <Form.Item label="Response timeout (ms)">
            <InputNumber value={config.responseTimeoutMs == null ? null : Number(String(config.responseTimeoutMs))} onChange={(v) => updateConfig({ responseTimeoutMs: v ?? undefined })} />
          </Form.Item>
          {go && (
            <Form.Item
              label="Idempotent"
              extra="Safe to run more than once for the same call, here and in every system it reaches. cyoda-go may then try it on another compute node."
            >
              <Switch aria-label="Idempotent" checked={config.idempotent === true} onChange={setIdempotent} />
            </Form.Item>
          )}
        </>
      )}
      {p.type === 'scheduled' && (
        <>
          <Form.Item label="Delay (ms)">
            <InputNumber value={config.delayMs ?? null} onChange={(v) => updateConfig({ delayMs: v ?? undefined })} />
          </Form.Item>
          <Form.Item label="Timeout (ms)">
            <InputNumber value={config.timeoutMs ?? null} onChange={(v) => updateConfig({ timeoutMs: v ?? undefined })} />
          </Form.Item>
          <Form.Item label="Transition to fire">
            <Input value={config.transition ?? ''} onChange={(e) => updateConfig({ transition: e.target.value })} />
          </Form.Item>
        </>
      )}
      <Button danger onClick={() => store.getState().deleteProcessor(stateName, transitionIndex, processorIndex)}>
        Remove processor
      </Button>
    </Form>
  );
};
