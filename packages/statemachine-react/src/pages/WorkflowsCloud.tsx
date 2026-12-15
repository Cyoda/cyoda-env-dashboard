/**
 * The Workflows screen: the ModelPicker selects a model, and the WorkflowsTable
 * lists its workflows with the actions of each row.
 *
 * The selection is in the address, ?entityName=...&modelVersion=..., so reload
 * and deep links work.
 *
 * Open leads to the read-only view. Duplicate, Rename, Activate and Deactivate
 * are checked first and written as one import (spec 13a, ActionCheck); Import
 * adds a workflow file. There is no editing and no Delete.
 */

import React, { useState } from 'react';
import { Space, Typography, Button, Modal, App as AntApp } from 'antd';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ModelPicker } from '../components/cloud-workflows/ModelPicker';
import { WorkflowsTable } from '../components/cloud-workflows/WorkflowsTable';
import { NameInputDialog } from '../components/cloud-workflows/NameInputDialog';
import { ActionCheck } from '../components/cloud-workflows/ActionCheck';
import { ImportWorkflowDialog } from '../components/cloud-workflows/ImportWorkflowDialog';
import type { WorkflowAction } from '../components/cloud-workflows/actions/check';
import { useWorkflowsList, statemachineKeys } from '../hooks/useStatemachine';
import type { ModelRef } from '../gateways';

const { Title, Paragraph } = Typography;

function readModelRefFromUrl(params: URLSearchParams): ModelRef | null {
  const entityName = params.get('entityName');
  const versionStr = params.get('modelVersion');
  if (!entityName || !versionStr) return null;
  const v = parseInt(versionStr, 10);
  if (Number.isNaN(v)) return null;
  return { entityName, modelVersion: v };
}

type DialogState =
  | { kind: 'none' }
  | { kind: 'duplicate'; sourceName: string }
  | { kind: 'rename'; oldName: string }
  | { kind: 'check'; action: WorkflowAction; title: string; goLabel: string; done: string }
  | { kind: 'import' };

/** The dialog of a checked action on the list. */
function checked(action: Exclude<WorkflowAction, { kind: 'import' }>): DialogState {
  switch (action.kind) {
    case 'activate':
      return { kind: 'check', action, title: `Activate workflow "${action.name}"`, goLabel: `Activate "${action.name}"`, done: `Activated "${action.name}"` };
    case 'deactivate':
      return { kind: 'check', action, title: `Deactivate workflow "${action.name}"`, goLabel: `Deactivate "${action.name}"`, done: `Deactivated "${action.name}"` };
    case 'copy':
      return { kind: 'check', action, title: `Copy workflow "${action.name}"`, goLabel: `Copy to "${action.newName}"`, done: `Copied "${action.name}" to "${action.newName}"` };
    case 'rename':
      return { kind: 'check', action, title: `Rename workflow "${action.name}"`, goLabel: `Rename to "${action.newName}"`, done: `Renamed "${action.name}" to "${action.newName}"` };
  }
}

export const WorkflowsCloud: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const modelRef = readModelRefFromUrl(searchParams);

  const setModelRef = (next: ModelRef | null) => {
    // Picker selection is filter state, not navigation; replace history entries
    // so the back button isn't polluted with every model switch.
    if (next === null) {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams(
        { entityName: next.entityName, modelVersion: String(next.modelVersion) },
        { replace: true }
      );
    }
  };

  const { message } = AntApp.useApp();
  const queryClient = useQueryClient();
  const workflowsQuery = useWorkflowsList(modelRef);
  const workflows = workflowsQuery.data ?? [];

  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });

  const closeDialog = () => setDialog({ kind: 'none' });

  const handleEdit = (name: string) => {
    if (!modelRef) return;
    navigate(`/workflow/${encodeURIComponent(modelRef.entityName)}/${modelRef.modelVersion}/${encodeURIComponent(name)}`);
  };

  const handleDuplicateConfirm = (newName: string) => {
    if (dialog.kind !== 'duplicate') return;
    setDialog(checked({ kind: 'copy', name: dialog.sourceName, newName }));
  };

  const handleRenameConfirm = (newName: string) => {
    if (dialog.kind !== 'rename') return;
    if (newName === dialog.oldName) return closeDialog();
    setDialog(checked({ kind: 'rename', name: dialog.oldName, newName }));
  };

  /** After a checked action or an import was written. */
  const written = (done: string) => {
    queryClient.invalidateQueries({ queryKey: statemachineKeys.workflows() });
    message.success(done);
    closeDialog();
  };

  const existingNames = workflows.map((w) => w.name);

  return (
    <div style={{ padding: 24 }}>
      <Title level={2}>Workflows</Title>
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        <div>
          <Paragraph>Select an entity model to view its workflows.</Paragraph>
          <Space>
            <ModelPicker value={modelRef} onChange={setModelRef} />
            {/* Workflows are written elsewhere and imported, not made here. */}
            <Button type="primary" onClick={() => setDialog({ kind: 'import' })}>Import workflow</Button>
          </Space>
        </div>

        {modelRef && (
          <WorkflowsTable
            workflows={workflows}
            loading={workflowsQuery.isLoading}
            onEdit={handleEdit}
            onDuplicate={(name) => setDialog({ kind: 'duplicate', sourceName: name })}
            onRename={(name) => setDialog({ kind: 'rename', oldName: name })}
            onDeactivate={(name) => setDialog(checked({ kind: 'deactivate', name }))}
            onActivate={(name) => setDialog(checked({ kind: 'activate', name }))}
          />
        )}
      </Space>

      {dialog.kind === 'duplicate' && (
        <NameInputDialog
          open
          title={`Duplicate workflow "${dialog.sourceName}"`}
          existingNames={existingNames}
          onSubmit={handleDuplicateConfirm}
          onCancel={closeDialog}
        />
      )}

      {dialog.kind === 'rename' && (
        <NameInputDialog
          open
          title={`Rename workflow "${dialog.oldName}"`}
          existingNames={existingNames}
          allowedValue={dialog.oldName}
          initialValue={dialog.oldName}
          onSubmit={handleRenameConfirm}
          onCancel={closeDialog}
        />
      )}

      {dialog.kind === 'check' && modelRef && (
        <Modal title={dialog.title} open onCancel={closeDialog} footer={null} width={640} destroyOnHidden>
          <ActionCheck
            modelRef={modelRef}
            action={dialog.action}
            goLabel={dialog.goLabel}
            onDone={() => written(dialog.done)}
            onCancel={closeDialog}
          />
        </Modal>
      )}

      {dialog.kind === 'import' && (
        <ImportWorkflowDialog
          open
          initialModel={modelRef}
          onDone={(model, name) => {
            setModelRef(model);
            written(`Imported "${name}" into ${model.entityName}.${model.modelVersion}`);
          }}
          onCancel={closeDialog}
        />
      )}
    </div>
  );
};
