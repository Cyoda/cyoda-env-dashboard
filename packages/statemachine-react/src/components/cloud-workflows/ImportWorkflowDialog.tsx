/**
 * ImportWorkflowDialog — imports one workflow file into a model of cyoda-go
 * (spec 13a): what it changes against the stored workflow of its name, its
 * own cycles of automatic transitions, which the person confirms, then the
 * check, then the import, which allows cycles.
 */
import React, { useMemo, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Modal, Space, Typography } from 'antd';
import type { ModelRef, WorkflowDoc } from '../../gateways';
import { ModelPicker } from './ModelPicker';
import { ActionCheck } from './ActionCheck';
import type { WorkflowAction } from './actions/check';
import { describeChanges, readWorkflowFile, type Changes } from './actions/importFile';
import { findUnguardedCycles } from './actions/findUnguardedCycles';

const { Paragraph } = Typography;

export interface ImportWorkflowDialogProps {
  open: boolean;
  initialModel: ModelRef | null;
  onDone: (model: ModelRef, name: string) => void;
  onCancel: () => void;
}

type FileState = { doc: WorkflowDoc; serial: number } | { error: string } | null;

const quoted = (items: string[]) => items.map((i) => `"${i}"`).join(', ');

/** "a", "a and b", "a, b and c" */
const joined = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/** "a → b → a", or "a → b → c (and back)" when the walk leaves out its way back to "a". */
const cycleText = (cycle: string[]) => (cycle[cycle.length - 1] === cycle[0] ? cycle.join(' → ') : `${cycle.join(' → ')} (and back)`);

const ChangeList: React.FC<{ name: string; model: ModelRef; changes: Changes | 'new' }> = ({ name, model, changes }) => {
  const where = `${model.entityName}.${model.modelVersion}`;
  if (changes === 'new') {
    return <Paragraph style={{ margin: 0 }}>"{name}" is new in {where}. It is added after the model's other workflows.</Paragraph>;
  }
  const lines = [
    changes.statesAdded.length > 0 && `States added: ${quoted(changes.statesAdded)}`,
    changes.statesRemoved.length > 0 && `States removed: ${quoted(changes.statesRemoved)}`,
    changes.transitionsAdded.length > 0 && `Transitions added: ${quoted(changes.transitionsAdded)}`,
    changes.transitionsRemoved.length > 0 && `Transitions removed: ${quoted(changes.transitionsRemoved)}`,
    changes.transitionsChanged.length > 0 && `Transitions changed: ${quoted(changes.transitionsChanged)}`,
    ...changes.attachEntityChanged.map((c) => `Processor "${c.processor}" on "${c.transition}": attachEntity from ${c.from} to ${c.to}`),
    changes.criterionChanged && 'The workflow\'s criterion changes.',
    changes.active && (changes.active.to ? 'It becomes active.' : 'It becomes inactive.'),
  ].filter((line): line is string => typeof line === 'string');
  return (
    <div>
      <Paragraph style={{ marginBottom: 4 }}>It replaces the stored workflow "{name}" of {where}, in its place.</Paragraph>
      {lines.length > 0
        ? <ul style={{ margin: 0, paddingLeft: 20 }}>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
        : <Paragraph style={{ margin: 0 }}>States, transitions, criterion and active stay as they are.</Paragraph>}
      {changes.attachEntityChanged.some((c) => c.to) && (
        <Paragraph style={{ margin: '4px 0 0' }}>A processor without attachEntity in the file gets attachEntity true.</Paragraph>
      )}
    </div>
  );
};

export const ImportWorkflowDialog: React.FC<ImportWorkflowDialogProps> = ({ open, initialModel, onDone, onCancel }) => {
  const [model, setModel] = useState<ModelRef | null>(initialModel);
  const [file, setFile] = useState<FileState>(null);
  const [cyclesConfirmed, setCyclesConfirmed] = useState(false);
  // Only the read of the file chosen last counts.
  const choice = useRef(0);

  const chooseFile = async (chosen: File | undefined) => {
    const serial = ++choice.current;
    setCyclesConfirmed(false);
    if (!chosen) return setFile(null);
    let next: FileState;
    try {
      next = { doc: await readWorkflowFile(chosen), serial };
    } catch (err) {
      next = { error: (err as Error).message };
    }
    // A box ticked while this file was read belonged to the one shown then.
    if (serial === choice.current) {
      setCyclesConfirmed(false);
      setFile(next);
    }
  };

  const doc = file && 'doc' in file ? file.doc : null;
  const action = useMemo<WorkflowAction | null>(() => (doc ? { kind: 'import', workflow: doc } : null), [doc]);
  const cycles = useMemo(() => (doc ? findUnguardedCycles(doc) : []), [doc]);
  const cycleList = joined(cycles.map(cycleText));

  return (
    <Modal title="Import a workflow" open={open} onCancel={onCancel} footer={null} width={720} destroyOnHidden>
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Paragraph style={{ margin: 0 }}>
          Choose a model and a JSON file that holds one workflow. A workflow of a name the model has replaces it in its
          place; a new one is added after the others.
        </Paragraph>
        <div>
          <div style={{ marginBottom: 4 }}>Model</div>
          <ModelPicker value={model} onChange={setModel} />
        </div>
        <div>
          <label htmlFor="import-workflow-file" style={{ display: 'block', marginBottom: 4 }}>Workflow file</label>
          <input
            id="import-workflow-file"
            type="file"
            accept=".json,application/json"
            onChange={(e) => chooseFile(e.target.files?.[0])}
          />
        </div>
        {file && 'error' in file && <Alert type="error" showIcon message={file.error} />}
        {cycles.length > 0 && (
          <Alert
            type="warning"
            showIcon
            message="Cycles of automatic transitions"
            description={
              <>
                <ul style={{ margin: '4px 0 8px', paddingLeft: 20 }}>
                  {cycles.map((c) => <li key={c.join('>')}>{cycleText(c)}</li>)}
                </ul>
                <Paragraph style={{ marginBottom: 8 }}>
                  These automatic transitions have no criterion: an entity goes round them without end, waiting only
                  where a transition is scheduled, as a workflow that polls does. cyoda-go takes such a workflow only
                  from an import that allows cycles.
                </Paragraph>
                <Checkbox checked={cyclesConfirmed} onChange={(e) => setCyclesConfirmed(e.target.checked)}>
                  Import "{doc?.name}" with the {cycles.length === 1 ? 'cycle' : 'cycles'} {cycleList}
                </Checkbox>
              </>
            }
          />
        )}
        {model && doc && action ? (
          <ActionCheck
            key={`${model.entityName}/${model.modelVersion}/${file && 'serial' in file ? file.serial : ''}`}
            modelRef={model}
            action={action}
            goLabel={`Import "${doc.name}"`}
            confirmed={cycles.length === 0 || cyclesConfirmed}
            describe={(checked) => (
              <ChangeList name={doc.name} model={model} changes={describeChanges(checked.stored.find((w) => w.name === doc.name), doc)} />
            )}
            onDone={() => onDone(model, doc.name)}
            onCancel={onCancel}
          />
        ) : (
          <Space style={{ justifyContent: 'flex-end', width: '100%' }}>
            <Button onClick={onCancel}>Cancel</Button>
          </Space>
        )}
      </Space>
    </Modal>
  );
};
