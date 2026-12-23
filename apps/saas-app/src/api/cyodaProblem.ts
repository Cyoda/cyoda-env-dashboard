import { isAxiosError } from 'axios';

export interface CyodaProblem {
  status?: number;
  /** cyoda-go's `properties.errorCode`. */
  code?: string;
  detail?: string;
  /** cyoda-go's `properties.fieldPath`, when it names the field, as in `legs[0].m`. */
  fieldPath?: string;
}

/** What cyoda-go said went wrong, from the problem body of a failed call. */
export function problemOf(error: unknown): CyodaProblem {
  if (isAxiosError(error)) {
    const body = (error.response?.data ?? {}) as {
      detail?: unknown;
      properties?: { errorCode?: unknown; fieldPath?: unknown };
    };
    const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
    const problem: CyodaProblem = {
      status: error.response?.status,
      code: text(body.properties?.errorCode),
      detail: text(body.detail) ?? error.message,
    };
    const fieldPath = text(body.properties?.fieldPath);
    if (fieldPath !== undefined) problem.fieldPath = fieldPath;
    return problem;
  }
  if (error instanceof Error) return { status: undefined, code: undefined, detail: error.message };
  return { status: undefined, code: undefined, detail: undefined };
}

/** True when somebody else changed the entity since it was loaded. */
export function isStale(error: unknown): boolean {
  const { status, code } = problemOf(error);
  return status === 412 || code === 'CONFLICT';
}
