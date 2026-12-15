/**
 * A workflow file chosen for import, and what it changes against the stored
 * workflow of the same name.
 */
import { parseKeepingNumbers } from '../../../gateways/exactJson';
import type { TransitionDefinition, WorkflowDoc } from '../../../gateways';

/** The dashboard's limit on a request body. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** jsdom's File has no text(). */
function readText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error(`The file cannot be read: ${reader.error?.message ?? 'unknown error'}`));
    reader.readAsText(file);
  });
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The one workflow in a file: a workflow, or an export or import body holding
 * one. Numbers keep their text (exactJson.ts). cyoda-go checks the rest.
 */
export async function readWorkflowFile(file: Blob): Promise<WorkflowDoc> {
  if (file.size > MAX_FILE_BYTES) throw new Error('The file is larger than 10 MiB.');
  const text = await readText(file);
  try {
    JSON.parse(text);
  } catch (err) {
    throw new Error(`The file is not valid JSON: ${(err as Error).message}`);
  }
  let value = parseKeepingNumbers(text);
  if (isObject(value) && Array.isArray(value.workflows)) {
    if (value.workflows.length !== 1) {
      throw new Error(`The file holds ${value.workflows.length} workflows; choose a file with one.`);
    }
    value = value.workflows[0];
  }
  if (!isObject(value) || typeof value.name !== 'string' || !isObject(value.states)) {
    throw new Error('The file holds no workflow.');
  }
  const version = value.version;
  if (version === undefined) throw new Error('The workflow has no schema version; cyoda-go takes 1.1 to 1.5.');
  if (typeof version !== 'string' || !/^1\.[1-5]$/.test(version)) {
    throw new Error(`The workflow's schema version is ${JSON.stringify(version)}; cyoda-go takes 1.1 to 1.5.`);
  }
  return value as unknown as WorkflowDoc;
}

export interface Changes {
  statesAdded: string[];
  statesRemoved: string[];
  /** "state: transition" */
  transitionsAdded: string[];
  transitionsRemoved: string[];
  transitionsChanged: string[];
  criterionChanged: boolean;
  active?: { from: boolean; to: boolean };
}

/** A transition as text, without the values cyoda-go leaves out of an export. */
function transitionText(t: TransitionDefinition): string {
  const { disabled, processors, criterion, ...rest } = t;
  return JSON.stringify({
    ...rest,
    ...(disabled ? { disabled } : {}),
    ...(processors && processors.length > 0 ? { processors } : {}),
    ...(criterion !== undefined && criterion !== null ? { criterion } : {}),
  });
}

function transitions(doc: WorkflowDoc): Map<string, string> {
  const result = new Map<string, string>();
  for (const [state, def] of Object.entries(doc.states ?? {})) {
    for (const t of def?.transitions ?? []) result.set(`${state}: ${t.name}`, transitionText(t));
  }
  return result;
}

const without = (a: Iterable<string>, b: { has(key: string): boolean }) => [...a].filter((k) => !b.has(k));

/** What `next` changes against the stored workflow of its name; 'new' if there is none. */
export function describeChanges(stored: WorkflowDoc | undefined, next: WorkflowDoc): Changes | 'new' {
  if (!stored) return 'new';
  const before = new Set(Object.keys(stored.states ?? {}));
  const after = new Set(Object.keys(next.states ?? {}));
  const tBefore = transitions(stored);
  const tAfter = transitions(next);
  const wasActive = stored.active !== false;
  const isActive = next.active !== false;
  return {
    statesAdded: without(after, before),
    statesRemoved: without(before, after),
    transitionsAdded: without(tAfter.keys(), tBefore),
    transitionsRemoved: without(tBefore.keys(), tAfter),
    transitionsChanged: [...tAfter].filter(([k, text]) => tBefore.has(k) && tBefore.get(k) !== text).map(([k]) => k),
    criterionChanged: JSON.stringify(stored.criterion ?? null) !== JSON.stringify(next.criterion ?? null),
    ...(wasActive !== isActive ? { active: { from: wasActive, to: isActive } } : {}),
  };
}
