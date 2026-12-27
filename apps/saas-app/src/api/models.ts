/**
 * Calls for the model of an entity
 */

import axios from './axios';
import { exactResponse, parseKeepingNumbers } from './exactJson';
import type { ModelRef } from './workflows/workflowDocTypes';

/**
 * Loads the types of a model as cyoda-go exports them (SIMPLE_VIEW). The answer
 * is returned as it is; reading it is up to the caller. Numbers keep their digits.
 */
export async function loadSimpleView(ref: ModelRef): Promise<unknown> {
  const config = { muteErrors: true, ...exactResponse } as unknown as Parameters<typeof axios.get>[1];
  const response = await axios.get<unknown>(
    `/model/export/SIMPLE_VIEW/${encodeURIComponent(ref.entityName)}/${ref.modelVersion}`,
    config,
  );
  return response.data;
}

/** The formats cyoda-go exports a model in. */
export type ExportFormat = 'SIMPLE_VIEW' | 'JSON_SCHEMA';

const isSuccess = (status: number | undefined) => status !== undefined && status >= 200 && status < 300;

/** Loads a model in one of the formats, as text, exactly as cyoda-go sent it. */
export async function exportModel(ref: ModelRef, format: ExportFormat): Promise<string> {
  const config = {
    muteErrors: true,
    // The problem of a failed call is read as always (problemOf).
    transformResponse: (text: unknown, _headers: unknown, status?: number): unknown =>
      typeof text === 'string' && !isSuccess(status) ? parseKeepingNumbers(text) : text,
  } as unknown as Parameters<typeof axios.get>[1];
  const response = await axios.get<string>(
    `/model/export/${format}/${encodeURIComponent(ref.entityName)}/${ref.modelVersion}`,
    config,
  );
  return response.data;
}

/**
 * Asks cyoda-go whether data fits the model, without saving anything or
 * changing the model. Numbers are sent digit for digit. `message` is
 * cyoda-go's text: on a misfit it names each one (see features/entity/lib/misfits.ts).
 */
export async function validateData(ref: ModelRef, data: unknown): Promise<{ fits: boolean; message: string }> {
  const config = { muteErrors: true } as unknown as Parameters<typeof axios.post>[2];
  const response = await axios.post<{ success?: unknown; message?: unknown }>(
    `/model/validate/${encodeURIComponent(ref.entityName)}/${ref.modelVersion}`,
    data,
    config,
  );
  const answer = response.data ?? {};
  return {
    fits: answer.success === true,
    message: typeof answer.message === 'string' ? answer.message : '',
  };
}
