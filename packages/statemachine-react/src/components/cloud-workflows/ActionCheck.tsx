/**
 * ActionCheck — runs the check of a workflow action, shows its verdict and
 * writes the action when the person goes ahead (spec 13a). It sits in a
 * dialog and brings its own buttons.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Input, Space, Spin, Typography } from 'antd';
import type { ModelRef } from '../../gateways';
import type { Refusal, Stuck, Verdict, WorkflowAction } from './actions/check';
import { checkAction, writeChecked, WorkflowsChangedError, type Checked } from './actions/runCheck';

const { Paragraph, Text } = Typography;

export interface ActionCheckProps {
  modelRef: ModelRef;
  action: WorkflowAction;
  /** The go-ahead button's text, e.g. `Deactivate "orders"`. */
  goLabel: string;
  /** Shown above the verdict, e.g. what an import changes. */
  describe?: (checked: Checked) => React.ReactNode;
  /** False while the caller still waits for a confirmation of its own, e.g. of a file's cycles. */
  confirmed?: boolean;
  onDone: () => void;
  onCancel: () => void;
}

type Status =
  | { kind: 'checking' }
  | { kind: 'failed'; message: string }
  | { kind: 'checked'; checked: Checked; writing?: boolean; writeError?: string; changed?: boolean };

const workflowName = (name: string | null) => (name === null ? "cyoda-go's default workflow" : `"${name}"`);

const entities = (n: number) => (n === 1 ? '1 entity' : `${n} entities`);

function listNames(names: Array<string | null>): string {
  const shown = names.map((n) => (n === null ? "cyoda-go's default workflow" : `"${n}"`));
  return shown.length <= 1 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

function refusalText(r: Refusal): string {
  if (r.kind === 'no-active' && r.already) {
    return 'This model has no active workflow, so cyoda-go runs every entity on its default workflow. Activate one of its workflows first, or import an active one.';
  }
  if (r.kind === 'no-active') {
    return 'No active workflow would be left in this model, and cyoda-go would run every entity on its default workflow. Activate another workflow first.';
  }
  return `"${r.workflow}" would be active but never chosen: "${r.catchAll}" comes before it, is active and has no criterion, so it takes every entity. Deactivate "${r.catchAll}" first, or import a version of it with a criterion.`;
}

const stuckText = (s: Stuck) => `${entities(s.count)} of ${s.workflow === null ? workflowName(null) : `workflow ${workflowName(s.workflow)}`} in state "${s.state}"`;

const Refusals: React.FC<{ refusals: Refusal[] }> = ({ refusals }) => (
  <Alert
    type="error"
    showIcon
    message="This cannot be done"
    description={refusals.map((r) => <Paragraph key={r.kind} style={{ margin: 0 }}>{refusalText(r)}</Paragraph>)}
  />
);

const StuckWarning: React.FC<{ stuck: Stuck[] }> = ({ stuck }) => (
  <Alert
    type="error"
    showIcon
    message="Entities would be stuck; some of them may be stuck already"
    description={
      <>
        <ul style={{ margin: '4px 0 8px', paddingLeft: 20 }}>
          {stuck.map((s) => <li key={`${s.workflow}/${s.state}`}>{stuckText(s)}</li>)}
        </ul>
        <Paragraph style={{ marginBottom: 8 }}>
          Their workflow would not declare the state they are in: cyoda-go would refuse their named transitions, and
          their automatic transitions would do nothing.
        </Paragraph>
        <Paragraph strong style={{ margin: 0 }}>
          Recommended: keep the old states in the workflow and move the entities out of them first, as part of a
          planned change.
        </Paragraph>
      </>
    }
  />
);

function NotChecked({ notChecked }: { notChecked: NonNullable<Verdict['notChecked']> }) {
  return (
    <Alert
      type="warning"
      showIcon
      message="Not checked"
      description={
        `The criterion of "${notChecked.functionIn}" holds a function condition, which cyoda-go cannot count. ` +
        `So the entities of ${listNames(notChecked.workflows)} were not checked.`
      }
    />
  );
}

export const ActionCheck: React.FC<ActionCheckProps> = ({ modelRef, action, goLabel, describe, confirmed = true, onDone, onCancel }) => {
  const [status, setStatus] = useState<Status>({ kind: 'checking' });
  const [typed, setTyped] = useState('');
  const [uncheckedAccepted, setUncheckedAccepted] = useState(false);

  // By its parts: the page around makes a new modelRef each time it renders.
  const { entityName, modelVersion } = modelRef;
  const run = useCallback(() => {
    let current = true;
    setStatus({ kind: 'checking' });
    setTyped('');
    setUncheckedAccepted(false);
    checkAction({ entityName, modelVersion }, action).then(
      (checked) => current && setStatus({ kind: 'checked', checked }),
      (err: Error) => current && setStatus({ kind: 'failed', message: err.message }),
    );
    return () => {
      current = false;
    };
  }, [entityName, modelVersion, action]);

  useEffect(() => run(), [run]);

  const close = <Button onClick={onCancel}>Close</Button>;
  const again = <Button onClick={() => run()}>Check again</Button>;

  if (status.kind === 'checking') {
    return (
      <Space direction="vertical" style={{ width: '100%' }}>
        <Spin tip="Checking which entities each workflow would handle…"><div style={{ height: 48 }} /></Spin>
        <Space style={{ justifyContent: 'flex-end', width: '100%' }}><Button onClick={onCancel}>Cancel</Button></Space>
      </Space>
    );
  }
  if (status.kind === 'failed') {
    return (
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Alert type="error" showIcon message={status.message} description="Nothing was changed." />
        <Space style={{ justifyContent: 'flex-end', width: '100%' }}>{again}{close}</Space>
      </Space>
    );
  }

  const { checked, writing, writeError, changed } = status;
  const { verdict, plan } = checked;
  const refused = verdict.refusals.length > 0;
  const nameMatches = typed === plan.subject;
  const canGo = confirmed && !refused && !writeError && (verdict.stuck.length === 0 || nameMatches) && (!verdict.notChecked || uncheckedAccepted);

  const go = async () => {
    setStatus({ kind: 'checked', checked, writing: true });
    try {
      await writeChecked(checked);
      onDone();
    } catch (err) {
      setStatus({ kind: 'checked', checked, writeError: (err as Error).message, changed: err instanceof WorkflowsChangedError });
    }
  };

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      {describe?.(checked)}
      {refused && <Refusals refusals={verdict.refusals} />}
      {!refused && verdict.stuck.length > 0 && <StuckWarning stuck={verdict.stuck} />}
      {!refused && verdict.notChecked && <NotChecked notChecked={verdict.notChecked} />}
      {!refused && verdict.stuck.length === 0 && (
        <Alert type="success" showIcon message={
          verdict.notChecked
            ? 'Every other workflow was checked: none of their entities would be left in a state their workflow does not declare.'
            : 'Checked: no entity would be left in a state its workflow does not declare.'
        } />
      )}
      {!refused && verdict.stuck.length > 0 && (
        <div>
          <label htmlFor="action-check-name">
            To go ahead anyway, type the workflow's name, <Text strong>{plan.subject}</Text>:
          </label>
          <Input id="action-check-name" aria-label="workflow name" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
      )}
      {!refused && verdict.notChecked && (
        <Checkbox checked={uncheckedAccepted} onChange={(e) => setUncheckedAccepted(e.target.checked)}>
          Go ahead without checking the entities of {listNames(verdict.notChecked.workflows)}
        </Checkbox>
      )}
      {writeError && <Alert type="error" showIcon message={writeError} />}
      <Space style={{ justifyContent: 'flex-end', width: '100%' }}>
        {(changed || writeError) && again}
        {refused ? close : <Button onClick={onCancel} disabled={writing}>Cancel</Button>}
        {!refused && (
          <Button type="primary" danger={verdict.stuck.length > 0} disabled={!canGo} loading={writing} onClick={go}>
            {goLabel}
          </Button>
        )}
      </Space>
    </Space>
  );
};
