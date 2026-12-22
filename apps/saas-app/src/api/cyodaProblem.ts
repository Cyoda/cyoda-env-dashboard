import { isAxiosError } from 'axios';

export interface CyodaProblem {
  status?: number;
  /** cyoda-go's `properties.errorCode`. */
  code?: string;
  detail?: string;
}

/** What cyoda-go said went wrong, from the problem body of a failed call. */
export function problemOf(error: unknown): CyodaProblem {
  if (isAxiosError(error)) {
    const body = (error.response?.data ?? {}) as { detail?: unknown; properties?: { errorCode?: unknown } };
    const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
    return {
      status: error.response?.status,
      code: text(body.properties?.errorCode),
      detail: text(body.detail) ?? error.message,
    };
  }
  if (error instanceof Error) return { status: undefined, code: undefined, detail: error.message };
  return { status: undefined, code: undefined, detail: undefined };
}

/** True when somebody else changed the entity since it was loaded. */
export function isStale(error: unknown): boolean {
  const { status, code } = problemOf(error);
  return status === 412 || code === 'CONFLICT';
}
