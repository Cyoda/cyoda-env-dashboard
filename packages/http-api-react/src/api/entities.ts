/**
 * The entity models, and the parts of an entity as cyoda-go returns it
 */

import axios from '../config/axios';

/**
 * One model in the answer of `GET /model/`. Its `modelName` becomes the
 * `entityName` of a `ModelRef`.
 */
export interface EntityModelListItem {
  id: string;
  modelName: string;
  modelVersion: number;
  currentState: string;
  modelUpdateDate?: string;
}

/**
 * Lists all entity models, for the model picker.
 */
export function getEntityModelList() {
  return axios.get<EntityModelListItem[]>('/model/');
}

/**
 * Envelope structure returned by GET /entity/{entityId}
 */
export interface CyodaCloudEntityEnvelope {
  type?: string;
  data?: Record<string, unknown>;
  meta?: CyodaCloudEntityMeta;
  [key: string]: unknown;
}

/**
 * Metadata from the entity envelope (state, dates, transition info)
 */
export interface CyodaCloudEntityMeta {
  id?: string;
  state?: string;
  creationDate?: string;
  lastUpdateTime?: string;
  previousTransition?: string;
  [key: string]: unknown;
}

/**
 * Extract the pure entity JSON from the envelope cyoda-go returns it in.
 * This is the format expected by PUT /entity/JSON/{entityId} endpoints.
 *
 * @param envelope - The answer of GET /entity/{entityId}
 * @returns The pure entity data, or the envelope itself as fallback
 */
export function extractCyodaEntityData(envelope: CyodaCloudEntityEnvelope | Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!envelope) return undefined;
  if ('data' in envelope && typeof envelope.data === 'object' && envelope.data !== null) {
    return envelope.data as Record<string, unknown>;
  }
  // Fallback: not in envelope format, return as-is
  return envelope as Record<string, unknown>;
}

/**
 * Extract the metadata from the envelope of an entity.
 * Contains state, previousTransition, creationDate, lastUpdateTime, etc.
 *
 * @param envelope - The answer of GET /entity/{entityId}
 * @returns The metadata object, or undefined if not available
 */
export function extractCyodaEntityMeta(envelope: CyodaCloudEntityEnvelope | Record<string, unknown> | undefined): CyodaCloudEntityMeta | undefined {
  if (!envelope) return undefined;
  if ('meta' in envelope && typeof envelope.meta === 'object' && envelope.meta !== null) {
    return envelope.meta as CyodaCloudEntityMeta;
  }
  return undefined;
}
