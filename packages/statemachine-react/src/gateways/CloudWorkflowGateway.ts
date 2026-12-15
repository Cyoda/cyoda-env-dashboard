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
import type { WorkflowGateway } from './WorkflowGateway';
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
 * while an import without it means true. Written out in what is sent back, a
 * false stays false; written out in what the read-only page shows and exports,
 * a file the dashboard hands out imports back to what is stored. The workflow
 * the gateway reads is left as cyoda-go exported it.
 */
export function withAttachEntity(doc: WorkflowDoc): WorkflowDoc {
  if (!HelperFeatureFlags.isCyodaGo() || !doc.states) return doc;
  const states = Object.fromEntries(Object.entries(doc.states).map(([name, state]) => [name, !state.transitions ? state : {
    ...state,
    transitions: state.transitions.map((t) => !t.processors ? t : {
      ...t,
      processors: t.processors.map((p) =>
        p.config && 'attachEntity' in p.config ? p : { ...p, config: { attachEntity: false, ...p.config } }),
    }),
  }]));
  return { ...doc, states };
}

/** A call whose failure the caller shows, instead of the usual notification. */
const quietly = { muteErrors: true } as unknown as Parameters<typeof axios.get>[1];

/**
 * The model's workflows as cyoda-go exports them. `checked`: a failure is the
 * caller's to show, and an answer without a list of workflows is one.
 */
async function exportedWorkflows(modelRef: ModelRef, options: { checked?: boolean } = {}): Promise<WorkflowDoc[]> {
  if (!HelperFeatureFlags.isCyodaGo()) {
    const response = await axios.get<WorkflowExportResponse>(exportUrl(modelRef));
    return response.data.workflows ?? [];
  }
  const response = await axios.get<WorkflowExportResponse>(exportUrl(modelRef), {
    ...(options.checked ? quietly : {}),
    // Numbers as cyoda-go wrote them (see exactJson.ts).
    transformResponse: (text: unknown) => (typeof text === 'string' ? parseKeepingNumbers(text) : text),
  });
  if (options.checked && !Array.isArray(response.data?.workflows)) {
    throw new Error(
      `cyoda-go answered the export of ${modelRef.entityName}.${modelRef.modelVersion} in a form the dashboard cannot read: it holds no list of workflows.`,
    );
  }
  return response.data.workflows ?? [];
}

/**
 * Body of an import that sends back workflows cyoda-go already holds. Its cycle
 * check looks at every workflow of the model, and a cycle it holds was let in
 * on purpose (`allowCycles`), say by a scheduled transition that polls.
 */
function reimport(importMode: WorkflowImportRequest['importMode'], workflows: WorkflowDoc[]): WorkflowImportRequest {
  return HelperFeatureFlags.isCyodaGo()
    ? { importMode, workflows: workflows.map(withAttachEntity), allowCycles: true }
    : { importMode, workflows };
}

/**
 * cyoda-go: the model's workflows in stored order, none if it never had one.
 * A failure is the caller's to show.
 */
export async function readStoredWorkflows(modelRef: ModelRef): Promise<WorkflowDoc[]> {
  try {
    return await exportedWorkflows(modelRef, { checked: true });
  } catch (err) {
    const code = (err as { response?: { data?: { properties?: { errorCode?: unknown } } } }).response?.data?.properties?.errorCode;
    if (code === 'WORKFLOW_NOT_FOUND') return [];
    throw err;
  }
}

/**
 * cyoda-go: one import. Workflows it already holds go back as reimport()
 * sends them. A file goes as it is, with cycles allowed: cyoda-go checks the
 * cycles of every workflow of the model, and those of the stored ones were let
 * in on purpose, while the file's own were named to the person, who confirmed
 * them (ImportWorkflowDialog). A failure is the caller's to show.
 */
export async function importWorkflows(
  modelRef: ModelRef,
  write: { importMode: 'MERGE' | 'REPLACE'; workflows: WorkflowDoc[]; stored: boolean },
): Promise<void> {
  const body = write.stored
    ? reimport(write.importMode, write.workflows)
    : { importMode: write.importMode, workflows: write.workflows, allowCycles: true };
  await axios.post(importUrl(modelRef), body, quietly);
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
    const body: WorkflowImportRequest = { importMode: mode, workflows: [withAttachEntity(doc)] };
    await axios.post(importUrl(modelRef), body);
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
