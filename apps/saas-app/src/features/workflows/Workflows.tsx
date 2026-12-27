/**
 * The workflows of a model: the WorkflowsTable lists them with the actions of
 * each row. The model comes from the address.
 *
 * Open leads to the read-only view. Duplicate, Rename, Activate and Deactivate
 * are checked first and written as one import (spec 13a, ActionCheck); Import
 * adds a workflow file. There is no editing and no Delete.
 */

import React, { useState } from 'react';
import { Space, Button, Modal, App as AntApp } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { modelName, sameModel, tabAddress, workflowAddress } from '../../addresses';
import { PageHeading } from '../../components/PageHeading';
import { WorkflowsTable } from './WorkflowsTable';
import { NameInputDialog } from './NameInputDialog';
import { ActionCheck } from './ActionCheck';
import { ImportWorkflowDialog } from './ImportWorkflowDialog';
import type { WorkflowAction } from './actions/check';
import { useWorkflowsList, queryKeys } from '../../api/queries';
import type { ModelRef } from '../../api/workflows';

export interface WorkflowsProps {
  modelRef: ModelRef;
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

export const Workflows: React.FC<WorkflowsProps> = ({ modelRef }) => {
  const navigate = useNavigate();
  const { message } = AntApp.useApp();
  const queryClient = useQueryClient();
  const workflowsQuery = useWorkflowsList(modelRef);
  const workflows = workflowsQuery.data ?? [];

  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });

  const closeDialog = () => setDialog({ kind: 'none' });

  const handleEdit = (name: string) => {
    navigate(workflowAddress(modelRef, name));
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
    queryClient.invalidateQueries({ queryKey: queryKeys.workflows() });
    message.success(done);
    closeDialog();
  };

  const existingNames = workflows.map((w) => w.name);

  return (
    <div style={{ padding: 24 }}>
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        <Space size="middle" wrap>
          <PageHeading title={`${modelName(modelRef)} · Workflows`}>Workflows</PageHeading>
          {/* Workflows are written elsewhere and imported, not made here. */}
          <Button type="primary" onClick={() => setDialog({ kind: 'import' })}>Import workflow</Button>
        </Space>

        <WorkflowsTable
          workflows={workflows}
          loading={workflowsQuery.isLoading}
          onEdit={handleEdit}
          onDuplicate={(name) => setDialog({ kind: 'duplicate', sourceName: name })}
          onRename={(name) => setDialog({ kind: 'rename', oldName: name })}
          onDeactivate={(name) => setDialog(checked({ kind: 'deactivate', name }))}
          onActivate={(name) => setDialog(checked({ kind: 'activate', name }))}
        />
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

      {dialog.kind === 'check' && (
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
            written(`Imported "${name}" into ${model.entityName}.${model.modelVersion}`);
            if (!sameModel(model, modelRef)) navigate(tabAddress(model, 'workflows'));
          }}
          onCancel={closeDialog}
        />
      )}
    </div>
  );
};
