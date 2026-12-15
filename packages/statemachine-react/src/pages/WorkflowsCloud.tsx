/**
 * WorkflowsCloud — the cloud Workflows list page (sub-branch 3).
 *
 * Two-stage UX:
 *   - Stage A: ModelPicker selects (entityName, modelVersion).
 *   - Stage B: WorkflowsTable lists the workflows for that model with row actions.
 *
 * URL state: ?entityName=...&modelVersion=... persists the selection so reload
 * and deep links work.
 *
 * Row actions dispatch through the gateway-backed React Query hooks:
 *   - Edit       → navigate to the cloud editor route (on cyoda-go: Open, read-only)
 *   - Duplicate  → NameInputDialog → useCopyWorkflow
 *   - Rename     → NameInputDialog (initial = source name) → useRenameWorkflow
 *   - Deactivate → useUpdateWorkflow with active: false
 *   - Activate   → useUpdateWorkflow with active: true
 *   - Delete     → DeleteWorkflowDialog → useDeleteWorkflow
 *
 * On cyoda-go each action is checked first and written as one import (spec
 * 13a, ActionCheck); Import adds a workflow file; there is no Delete.
 */

import React, { useState } from 'react';
import { Space, Typography, Button, Modal, App as AntApp } from 'antd';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { HelperFeatureFlags } from '@cyoda/http-api-react';
import { ModelPicker } from '../components/cloud-workflows/ModelPicker';
import { WorkflowsTable } from '../components/cloud-workflows/WorkflowsTable';
import { NameInputDialog } from '../components/cloud-workflows/NameInputDialog';
import { DeleteWorkflowDialog } from '../components/cloud-workflows/DeleteWorkflowDialog';
import { ActionCheck } from '../components/cloud-workflows/ActionCheck';
import { ImportWorkflowDialog } from '../components/cloud-workflows/ImportWorkflowDialog';
import type { WorkflowAction } from '../components/cloud-workflows/actions/check';
import {
  useWorkflowsList,
  useCopyWorkflow,
  useRenameWorkflow,
  useUpdateWorkflow,
  useDeleteWorkflow,
  statemachineKeys,
} from '../hooks/useStatemachine';
import { getWorkflowGateway } from '../gateways';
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
  | { kind: 'delete'; targetName: string }
  | { kind: 'check'; action: WorkflowAction; title: string; goLabel: string; done: string }
  | { kind: 'import' };

/** cyoda-go: the dialog of a checked action on the list. */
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
  const go = HelperFeatureFlags.isCyodaGo();
  const workflowsQuery = useWorkflowsList(modelRef);
  const workflows = workflowsQuery.data ?? [];

  const copyMutation = useCopyWorkflow();
  const renameMutation = useRenameWorkflow();
  const updateMutation = useUpdateWorkflow();
  const deleteMutation = useDeleteWorkflow();

  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });
  const [pendingActiveNames, setPendingActiveNames] = useState<ReadonlySet<string>>(new Set());

  const closeDialog = () => setDialog({ kind: 'none' });

  // For Deactivate / Activate we need the full doc to MERGE-save with active toggled.
  // Pull on-demand: when a row's button is clicked we load the doc, then save.
  // Track pendingActiveNames so the row's button is disabled while in flight,
  // preventing a double-click from overlapping load+save round-trips.
  const handleActiveToggle = async (name: string, active: boolean) => {
    if (!modelRef) return;
    if (go) return setDialog(checked({ kind: active ? 'activate' : 'deactivate', name }));
    setPendingActiveNames((prev) => {
      const next = new Set(prev);
      next.add(name);
      return next;
    });
    try {
      const gateway = getWorkflowGateway();
      const doc = await gateway.loadWorkflow(modelRef, name);
      await updateMutation.mutateAsync({ modelRef, doc: { ...doc, active } });
      message.success(active ? `Activated "${name}"` : `Deactivated "${name}"`);
    } catch (err) {
      message.error(`Failed to ${active ? 'activate' : 'deactivate'} "${name}": ${(err as Error).message}`);
    } finally {
      setPendingActiveNames((prev) => {
        const next = new Set(prev);
        next.delete(name);
        return next;
      });
    }
  };

  const handleEdit = (name: string) => {
    if (!modelRef) return;
    navigate(`/workflow/${encodeURIComponent(modelRef.entityName)}/${modelRef.modelVersion}/${encodeURIComponent(name)}`);
  };

  const handleDuplicateConfirm = async (newName: string) => {
    if (dialog.kind !== 'duplicate' || !modelRef) return;
    if (go) return setDialog(checked({ kind: 'copy', name: dialog.sourceName, newName }));
    try {
      await copyMutation.mutateAsync({
        modelRef,
        sourceName: dialog.sourceName,
        newName,
      });
      message.success(`Copied "${dialog.sourceName}" to "${newName}"`);
      closeDialog();
    } catch (err) {
      message.error(`Copy failed: ${(err as Error).message}`);
    }
  };

  const handleRenameConfirm = async (newName: string) => {
    if (dialog.kind !== 'rename' || !modelRef) return;
    if (go) {
      if (newName === dialog.oldName) return closeDialog();
      return setDialog(checked({ kind: 'rename', name: dialog.oldName, newName }));
    }
    try {
      await renameMutation.mutateAsync({
        modelRef,
        oldName: dialog.oldName,
        newName,
      });
      message.success(`Renamed "${dialog.oldName}" to "${newName}"`);
      closeDialog();
    } catch (err) {
      message.error(`Rename failed: ${(err as Error).message}`);
    }
  };

  const handleDeleteConfirm = async () => {
    if (dialog.kind !== 'delete' || !modelRef) return;
    try {
      await deleteMutation.mutateAsync({ modelRef, name: dialog.targetName });
      message.success(`Deleted "${dialog.targetName}"`);
      closeDialog();
    } catch (err) {
      message.error(`Delete failed: ${(err as Error).message}`);
    }
  };

  /** cyoda-go: after a checked action or an import was written. */
  const written = (done: string) => {
    queryClient.invalidateQueries({ queryKey: statemachineKeys.workflows() });
    message.success(done);
    closeDialog();
  };

  const existingNames = workflows.map((w) => w.name);

  // Snapshot timestamp for the disruptive delete dialog. We use dataUpdatedAt
  // from the React Query cache, which reflects when the listWorkflows export
  // last completed. The Delete dialog only opens on a row click, which
  // requires the table to have rendered, which requires data to have loaded —
  // so dataUpdatedAt should always be > 0 by the time this is read. The
  // fallback is defensive only.
  const snapshotAt =
    workflowsQuery.dataUpdatedAt > 0
      ? new Date(workflowsQuery.dataUpdatedAt)
      : new Date();

  return (
    <div style={{ padding: 24 }}>
      <Title level={2}>Workflows</Title>
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        <div>
          <Paragraph>Select an entity model to view its workflows.</Paragraph>
          <Space>
            <ModelPicker value={modelRef} onChange={setModelRef} />
            {/* On cyoda-go workflows are written elsewhere and imported, not made here. */}
            {go && <Button type="primary" onClick={() => setDialog({ kind: 'import' })}>Import workflow</Button>}
            {modelRef && !go && (
              <Button
                type="primary"
                onClick={() =>
                  navigate(
                    `/workflow/${encodeURIComponent(modelRef.entityName)}/${modelRef.modelVersion}/new`
                  )
                }
              >
                + Create new workflow
              </Button>
            )}
          </Space>
        </div>

        {modelRef && (
          <WorkflowsTable
            workflows={workflows}
            loading={workflowsQuery.isLoading}
            pendingActiveNames={pendingActiveNames}
            onEdit={handleEdit}
            onDuplicate={(name) => setDialog({ kind: 'duplicate', sourceName: name })}
            onRename={(name) => setDialog({ kind: 'rename', oldName: name })}
            onDeactivate={(name) => handleActiveToggle(name, false)}
            onActivate={(name) => handleActiveToggle(name, true)}
            onDelete={(name) => setDialog({ kind: 'delete', targetName: name })}
          />
        )}
      </Space>

      {dialog.kind === 'duplicate' && (
        <NameInputDialog
          open
          title={`Duplicate workflow "${dialog.sourceName}"`}
          existingNames={existingNames}
          confirmLoading={copyMutation.isPending}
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
          confirmLoading={renameMutation.isPending}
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

      {dialog.kind === 'delete' && (
        <DeleteWorkflowDialog
          open
          targetName={dialog.targetName}
          keptNames={existingNames.filter((n) => n !== dialog.targetName)}
          snapshotAt={snapshotAt}
          confirmLoading={deleteMutation.isPending}
          onConfirm={handleDeleteConfirm}
          onCancel={closeDialog}
          onRefresh={() => {
            workflowsQuery.refetch();
          }}
        />
      )}
    </div>
  );
};
