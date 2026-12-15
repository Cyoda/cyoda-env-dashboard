/**
 * CloudWorkflowGateway — reads and writes whole workflow documents.
 *
 * Maps WorkflowGateway operations to two endpoints of cyoda-go:
 *   - GET  /model/{entityName}/{modelVersion}/workflow/export
 *   - POST /model/{entityName}/{modelVersion}/workflow/import
 * `cyoda help workflows` describes them, `cyoda help openapi yaml` prints their
 * schemas.
 *
 * Stateless — instantiation is free. The factory creates a fresh instance per
 * call (see `getWorkflowGateway()`).
 */

import { axios } from '@cyoda/http-api-react';
import { WorkflowNotFoundError } from './errors';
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
  if (!doc.states) return doc;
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
  return { importMode, workflows: workflows.map(withAttachEntity), allowCycles: true };
}

/**
 * The model's workflows in stored order, none if it never had one.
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
 * One import. Workflows cyoda-go already holds go back as reimport()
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
}
