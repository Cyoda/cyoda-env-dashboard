/**
 * CloudWorkflowGateway — calls the cloud document-based workflow API.
 *
 * Maps WorkflowGateway operations to the two endpoints documented in
 * `docs/cyoda-cloud/api/openapi-workflow.yml`:
 *   - GET  /model/{entityName}/{modelVersion}/workflow/export
 *   - POST /model/{entityName}/{modelVersion}/workflow/import
 *
 * Stateless — instantiation is free. The factory creates a fresh instance per
 * call (see `getWorkflowGateway()`); do not introduce a singleton cache here
 * without revisiting the HMR-flag-flip behavior the factory test pins.
 */

import { axios, HelperFeatureFlags } from '@cyoda/http-api-react';
import { MustHaveActiveWorkflowError, RenameIncompleteError, WorkflowNotFoundError } from './errors';
import { parseKeepingNumbers } from './exactJson';
import type { SaveWorkflowOptions, WorkflowGateway } from './WorkflowGateway';
import type {
  ModelRef,
  WorkflowDoc,
  WorkflowExportResponse,
  WorkflowImportRequest,
  WorkflowSummary,
} from './workflowDocTypes';

function exportUrl(modelRef: ModelRef): string {
  return `/model/${encodeURIComponent(modelRef.entityName)}/${modelRef.modelVersion}/workflow/export`;
}

function importUrl(modelRef: ModelRef): string {
  return `/model/${encodeURIComponent(modelRef.entityName)}/${modelRef.modelVersion}/workflow/import`;
}

/**
 * cyoda-go 0.9.1 exports a processor's `attachEntity` only when it is true,
 * while an import without it means true. Written out, a false stays false
 * when the workflow is sent back.
 */
function withAttachEntity(doc: WorkflowDoc): WorkflowDoc {
  for (const state of Object.values(doc.states ?? {})) {
    for (const t of state.transitions ?? []) {
      for (const p of t.processors ?? []) {
        if (!p.config || !('attachEntity' in p.config)) p.config = { attachEntity: false, ...p.config };
      }
    }
  }
  return doc;
}

/** The model's workflows as cyoda-go exports them, ready to be sent back unchanged. */
async function exportedWorkflows(modelRef: ModelRef): Promise<WorkflowDoc[]> {
  if (!HelperFeatureFlags.isCyodaGo()) {
    const response = await axios.get<WorkflowExportResponse>(exportUrl(modelRef));
    return response.data.workflows ?? [];
  }
  const response = await axios.get<WorkflowExportResponse>(exportUrl(modelRef), {
    // Numbers as cyoda-go wrote them (see exactJson.ts).
    transformResponse: (text: unknown) => (typeof text === 'string' ? parseKeepingNumbers(text) : text),
  });
  return (response.data.workflows ?? []).map(withAttachEntity);
}

/**
 * Body of an import that sends back workflows cyoda-go already holds. Its cycle
 * check looks at every workflow of the model, and a cycle it holds was let in
 * on purpose (`allowCycles`), say by a scheduled transition that polls.
 */
function reimport(importMode: WorkflowImportRequest['importMode'], workflows: WorkflowDoc[]): WorkflowImportRequest {
  return HelperFeatureFlags.isCyodaGo()
    ? { importMode, workflows, allowCycles: true }
    : { importMode, workflows };
}

function toSummary(doc: WorkflowDoc): WorkflowSummary {
  return {
    name: doc.name,
    desc: doc.desc,
    active: doc.active,
    initialState: doc.initialState,
    criterion: doc.criterion,
  };
}

export class CloudWorkflowGateway implements WorkflowGateway {
  async listWorkflows(modelRef: ModelRef | null): Promise<WorkflowSummary[]> {
    if (modelRef === null) {
      throw new Error('CloudWorkflowGateway.listWorkflows: modelRef is required');
    }
    return (await exportedWorkflows(modelRef)).map(toSummary);
  }

  async loadWorkflow(modelRef: ModelRef | null, name: string): Promise<WorkflowDoc> {
    if (modelRef === null) {
      throw new Error('CloudWorkflowGateway.loadWorkflow: modelRef is required');
    }
    const found = (await exportedWorkflows(modelRef)).find((w) => w.name === name);
    if (!found) {
      throw new WorkflowNotFoundError(modelRef.entityName, modelRef.modelVersion, name);
    }
    return found;
  }

  async saveWorkflow(
    modelRef: ModelRef | null,
    doc: WorkflowDoc,
    mode: 'MERGE',
    options: SaveWorkflowOptions = {}
  ): Promise<{ key: string }> {
    if (modelRef === null) {
      throw new Error('CloudWorkflowGateway.saveWorkflow: modelRef is required');
    }
    // If this MERGE would deactivate a workflow, ensure at least one OTHER
    // active workflow remains. We don't know what the existing active state
    // is without a fetch, so only enforce when the caller is explicitly
    // setting active=false.
    if (doc.active === false) {
      const all = await exportedWorkflows(modelRef);
      const otherActive = all.filter((w) => w.active && w.name !== doc.name);
      if (otherActive.length === 0) {
        throw new MustHaveActiveWorkflowError(
          modelRef.entityName,
          modelRef.modelVersion,
          doc.name,
          'deactivate'
        );
      }
    }
    const body: WorkflowImportRequest = { importMode: mode, workflows: [doc] };
    if (options.allowCycles && HelperFeatureFlags.isCyodaGo()) body.allowCycles = true;
    if (options.quiet) {
      // muteErrors is the axios instance's own setting (see http-api-react's axios config).
      await axios.post(importUrl(modelRef), body, { muteErrors: true } as Record<string, unknown>);
    } else {
      await axios.post(importUrl(modelRef), body);
    }
    return { key: doc.name };
  }

  async deleteWorkflow(modelRef: ModelRef | null, name: string): Promise<void> {
    if (modelRef === null) {
      throw new Error('CloudWorkflowGateway.deleteWorkflow: modelRef is required');
    }
    const all = await exportedWorkflows(modelRef);
    const remaining = all.filter((w) => w.name !== name);
    const remainingActive = remaining.filter((w) => w.active);
    if (remainingActive.length === 0) {
      throw new MustHaveActiveWorkflowError(
        modelRef.entityName,
        modelRef.modelVersion,
        name,
        'delete'
      );
    }
    if (remaining.length === all.length) {
      // Target wasn't in the export (already deleted by another caller, or never existed).
      // Nothing to do.
      return;
    }
    await axios.post(importUrl(modelRef), reimport('REPLACE', remaining));
  }

  async copyWorkflow(
    modelRef: ModelRef | null,
    sourceName: string,
    newName: string
  ): Promise<{ key: string }> {
    if (modelRef === null) {
      throw new Error('CloudWorkflowGateway.copyWorkflow: modelRef is required');
    }
    const all = await exportedWorkflows(modelRef);

    if (all.some((w) => w.name === newName)) {
      throw new Error(
        `Cannot copy: a workflow named "${newName}" already exists in model ` +
          `${modelRef.entityName} v${modelRef.modelVersion}`
      );
    }

    const source = all.find((w) => w.name === sourceName);
    if (!source) {
      throw new WorkflowNotFoundError(modelRef.entityName, modelRef.modelVersion, sourceName);
    }

    const clone: WorkflowDoc = { ...source, name: newName };
    await axios.post(importUrl(modelRef), reimport('MERGE', [clone]));
    return { key: newName };
  }

  async renameWorkflow(
    modelRef: ModelRef | null,
    oldName: string,
    newName: string
  ): Promise<void> {
    if (modelRef === null) {
      throw new Error('CloudWorkflowGateway.renameWorkflow: modelRef is required');
    }
    if (oldName === newName) {
      return; // no-op: rename to the same name has no effect
    }
    // Copy first; if this throws, no state has changed and the caller sees the underlying error.
    await this.copyWorkflow(modelRef, oldName, newName);
    // Then delete the old. If this throws, we wrap it in RenameIncompleteError so the caller
    // can prompt the user (retry delete vs. discard the new copy).
    try {
      await this.deleteWorkflow(modelRef, oldName);
    } catch (cause) {
      throw new RenameIncompleteError(oldName, newName, cause);
    }
  }
}
