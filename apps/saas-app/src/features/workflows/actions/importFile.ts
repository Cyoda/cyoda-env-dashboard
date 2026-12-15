/**
 * A workflow file chosen for import, and what it changes against the stored
 * workflow of the same name.
 */
import { ExactNumber, parseKeepingNumbers } from '../../../api/workflows/exactJson';
import type { ProcessorDefinition, TransitionDefinition, WorkflowDoc } from '../../../api/workflows';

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

export interface AttachEntityChange {
  /** "state: transition" */
  transition: string;
  processor: string;
  from: boolean;
  to: boolean;
}

export interface Changes {
  statesAdded: string[];
  statesRemoved: string[];
  /** "state: transition" */
  transitionsAdded: string[];
  transitionsRemoved: string[];
  transitionsChanged: string[];
  /** Processors of transitions on both sides whose attachEntity changes. */
  attachEntityChanged: AttachEntityChange[];
  criterionChanged: boolean;
  active?: { from: boolean; to: boolean };
}

/**
 * A processor's attachEntity. cyoda-go 0.9.1 exports it only when it is true,
 * so a stored workflow without it means false; an import without it stores
 * true, so a file without it means true.
 */
type Side = 'stored' | 'file';
function attachEntity(p: ProcessorDefinition, side: Side): boolean {
  const value = (p.config as { attachEntity?: unknown } | undefined)?.attachEntity;
  return typeof value === 'boolean' ? value : side === 'file';
}

/** JSON whose objects have their keys in order, so that only content counts. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object' || value instanceof ExactNumber) return value;
  return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical((value as Record<string, unknown>)[k])]));
}

/** A transition as text, without the values cyoda-go leaves out of an export, attachEntity written out. */
function transitionText(t: TransitionDefinition, side: Side): string {
  const { disabled, processors, criterion, ...rest } = t;
  return JSON.stringify(canonical({
    ...rest,
    ...(disabled ? { disabled } : {}),
    ...(processors && processors.length > 0
      ? { processors: processors.map((p) => ({ ...p, config: { ...p.config, attachEntity: attachEntity(p, side) } })) }
      : {}),
    ...(criterion !== undefined && criterion !== null ? { criterion } : {}),
  }));
}

function transitions(doc: WorkflowDoc): Map<string, TransitionDefinition> {
  const result = new Map<string, TransitionDefinition>();
  for (const [state, def] of Object.entries(doc.states ?? {})) {
    for (const t of def?.transitions ?? []) result.set(`${state}: ${t.name}`, t);
  }
  return result;
}

const without = (a: Iterable<string>, b: { has(key: string): boolean }) => [...a].filter((k) => !b.has(k));

/** The processors at the same place and of the same name in both, whose attachEntity differs. */
function attachEntityChanges(key: string, before: TransitionDefinition, after: TransitionDefinition): AttachEntityChange[] {
  return (after.processors ?? []).flatMap((p, i) => {
    const old = before.processors?.[i];
    if (!old || old.name !== p.name) return [];
    const from = attachEntity(old, 'stored');
    const to = attachEntity(p, 'file');
    return from === to ? [] : [{ transition: key, processor: p.name, from, to }];
  });
}

/**
 * What the file's workflow `next` changes against the stored workflow of its
 * name; 'new' if there is none.
 */
export function describeChanges(stored: WorkflowDoc | undefined, next: WorkflowDoc): Changes | 'new' {
  if (!stored) return 'new';
  const before = new Set(Object.keys(stored.states ?? {}));
  const after = new Set(Object.keys(next.states ?? {}));
  const tBefore = transitions(stored);
  const tAfter = transitions(next);
  const both = [...tAfter].filter(([k]) => tBefore.has(k));
  const wasActive = stored.active !== false;
  const isActive = next.active !== false;
  return {
    statesAdded: without(after, before),
    statesRemoved: without(before, after),
    transitionsAdded: without(tAfter.keys(), tBefore),
    transitionsRemoved: without(tBefore.keys(), tAfter),
    transitionsChanged: both.filter(([k, t]) => transitionText(tBefore.get(k)!, 'stored') !== transitionText(t, 'file')).map(([k]) => k),
    attachEntityChanged: both.flatMap(([k, t]) => attachEntityChanges(k, tBefore.get(k)!, t)),
    criterionChanged: JSON.stringify(canonical(stored.criterion ?? null)) !== JSON.stringify(canonical(next.criterion ?? null)),
    ...(wasActive !== isActive ? { active: { from: wasActive, to: isActive } } : {}),
  };
}
