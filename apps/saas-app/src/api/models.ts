/**
 * Calls for the model of an entity
 */

import axios from './axios';
import { exactResponse } from './exactJson';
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
