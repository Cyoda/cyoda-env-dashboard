/**
 * HttpInstancesGateway — calls the entity API of cyoda-go.
 *
 * Spec: docs/superpowers/specs/2026-04-17-cloud-instances-design.md §3.3
 */
import { axios, extractCyodaEntityData, extractCyodaEntityMeta, type CyodaEntityEnvelope } from '..';
import { exactResponse, parseExact, type Json } from '../exactJson';
import { TooManyEntityIdsError } from './errors';
import type { ModelRef } from '../workflows/workflowDocTypes';
import type {
  AuditEvent,
  AuditEventsPage,
  EntityEnvelopeResponse,
  EntityChange,
  EntitySummary,
  InstancesGateway,
  InstancesPage,
} from './InstancesGateway';

/**
 * A direct search answers with one entity per line (application/x-ndjson).
 * The body is read as JSON, so a single line arrives as an object, and no
 * line or several as text. Numbers keep every digit (see api/exactJson.ts).
 */
function readEntityLines(body: unknown): CyodaEntityEnvelope[] {
  if (Array.isArray(body)) return body;
  if (typeof body === 'string') {
    return body.split('\n').filter((line) => line.trim() !== '').map((line) => parseExact(line) as CyodaEntityEnvelope);
  }
  return body ? [body as CyodaEntityEnvelope] : [];
}

/** An entity of a list or search, with its data, every digit kept. */
function summaryOf(env: CyodaEntityEnvelope, modelRef: ModelRef): EntitySummary {
  return {
    entityId: String(env.meta?.id ?? ''),
    entityName: modelRef.entityName,
    modelVersion: modelRef.modelVersion,
    state: String(env.meta?.state ?? ''),
    creationDate: env.meta?.creationDate as string | undefined,
    lastUpdateTime: env.meta?.lastUpdateTime as string | undefined,
    data: (env.data ?? null) as Json,
  };
}

/** A save that only goes through on the version that was loaded; the caller shows a failure. */
function saving(ifMatch: string): Parameters<typeof axios.put>[2] {
  return { headers: { 'If-Match': ifMatch }, muteErrors: true } as unknown as Parameters<typeof axios.put>[2];
}

/** Params and the mute flag, or nothing when neither is set. */
function requestConfig(params: Record<string, unknown>, muteErrors?: boolean): Parameters<typeof axios.get>[1] {
  const config: Record<string, unknown> = {};
  if (Object.keys(params).length > 0) config.params = params;
  if (muteErrors) config.muteErrors = true;
  return Object.keys(config).length > 0 ? (config as Parameters<typeof axios.get>[1]) : undefined;
}

/** `executedBy` of a change: `{id, kind}`, absent on a change recorded without attribution. */
function executedByOf(value: unknown): EntityChange['executedBy'] {
  if (typeof value !== 'object' || value === null) return undefined;
  const { id, kind } = value as { id?: unknown; kind?: unknown };
  if (typeof id !== 'string' || id === '') return undefined;
  return typeof kind === 'string' ? { id, kind } : { id };
}

export class HttpInstancesGateway implements InstancesGateway {
  async list(modelRef: ModelRef, opts: {
    pageSize?: number; pageNumber?: number; entityIds?: string[];
  }): Promise<InstancesPage> {
    if (opts.entityIds && opts.entityIds.length > 0) {
      if (opts.entityIds.length > 100) {
        throw new TooManyEntityIdsError(opts.entityIds.length);
      }
      const criterion = {
        type: 'group' as const,
        operator: 'OR' as const,
        conditions: opts.entityIds.map((id) => ({
          type: 'lifecycle' as const,
          field: 'id',
          operation: 'EQUALS',
          value: id,
        })),
      };
      return this.search(modelRef, criterion);
    }
    const url = `/entity/${encodeURIComponent(modelRef.entityName)}/${modelRef.modelVersion}`;
    const params: Record<string, unknown> = {};
    if (opts.pageSize !== undefined) params.pageSize = opts.pageSize;
    if (opts.pageNumber !== undefined) params.pageNumber = opts.pageNumber;
    const response = await axios.get<CyodaEntityEnvelope[]>(url, {
      ...exactResponse,
      ...(Object.keys(params).length > 0 ? { params } : {}),
    } as Parameters<typeof axios.get>[1]);
    const items = (response.data ?? []).map((env) => summaryOf(env, modelRef));
    return {
      items,
      hasMore: opts.pageSize !== undefined && items.length === opts.pageSize,
    };
  }
  /** The id search: one page, all it finds. Searches with conditions run in the background (searchJob.ts). */
  async search(modelRef: ModelRef, criterion: unknown): Promise<InstancesPage> {
    const url = `/search/direct/${encodeURIComponent(modelRef.entityName)}/${modelRef.modelVersion}`;
    const response = await axios.post<unknown>(url, criterion, exactResponse as Parameters<typeof axios.post>[2]);
    return { items: readEntityLines(response.data).map((env) => summaryOf(env, modelRef)), hasMore: false };
  }
  async load(entityId: string, opts: { pointInTime?: string; transactionId?: string; muteErrors?: boolean } = {}): Promise<EntityEnvelopeResponse> {
    const url = `/entity/${encodeURIComponent(entityId)}`;
    const lparams: Record<string, unknown> = {};
    if (opts.pointInTime !== undefined) lparams.pointInTime = opts.pointInTime;
    if (opts.transactionId !== undefined) lparams.transactionId = opts.transactionId;
    // Numbers as cyoda-go wrote them (see api/exactJson.ts).
    const response = await axios.get<CyodaEntityEnvelope>(url, {
      ...exactResponse,
      ...(Object.keys(lparams).length > 0 ? { params: lparams } : {}),
      ...(opts.muteErrors ? { muteErrors: true } : {}),
    } as Parameters<typeof axios.get>[1]);
    return {
      data: extractCyodaEntityData(response.data),
      meta: extractCyodaEntityMeta(response.data),
    };
  }
  async loadChanges(entityId: string, opts: { pointInTime?: string; muteErrors?: boolean } = {}): Promise<EntityChange[]> {
    const url = `/entity/${encodeURIComponent(entityId)}/changes`;
    const params: Record<string, unknown> = {};
    if (opts.pointInTime !== undefined) params.pointInTime = opts.pointInTime;
    const response = await axios.get<any[]>(url, requestConfig(params, opts.muteErrors));
    return (response.data ?? []).map((c) => ({
      transactionId: String(c.transactionId ?? ''),
      timestamp: String(c.timeOfChange ?? ''),
      user: c.user,
      changeType: c.changeType,
      fieldsChangedCount: typeof c.fieldsChangedCount === 'number' ? c.fieldsChangedCount : undefined,
      executedBy: executedByOf(c.executedBy),
    }));
  }
  async loadAuditEvents(entityId: string, opts: { cursor?: string; limit?: number; severity?: string; transactionId?: string; eventType?: string; muteErrors?: boolean } = {}): Promise<AuditEventsPage> {
    const url = `/audit/entity/${encodeURIComponent(entityId)}`;
    const params: Record<string, unknown> = {};
    if (opts.eventType !== undefined) params.eventType = opts.eventType;
    if (opts.cursor !== undefined) params.cursor = opts.cursor;
    if (opts.limit !== undefined) params.limit = opts.limit;
    if (opts.severity !== undefined) params.severity = opts.severity;
    if (opts.transactionId !== undefined) params.transactionId = opts.transactionId;
    const response = await axios.get<{ items: AuditEvent[]; pagination?: { hasNext?: boolean; nextCursor?: string } }>(
      // The data of an event may hold numbers of the entity: as cyoda-go wrote them.
      url, { ...exactResponse, ...requestConfig(params, opts.muteErrors) } as Parameters<typeof axios.get>[1],
    );
    return {
      items: response.data?.items ?? [],
      hasNext: response.data?.pagination?.hasNext ?? false,
      nextCursor: response.data?.pagination?.nextCursor,
    };
  }
  async loadTransitionNames(entityId: string): Promise<string[]> {
    const url = `/entity/${encodeURIComponent(entityId)}/transitions`;
    const response = await axios.get<unknown>(url, requestConfig({}, true));
    const names = response.data;
    return Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string') : [];
  }
  async save(entityId: string, data: unknown, ifMatch: string, transition?: string): Promise<{ transactionId: string }> {
    let url = `/entity/JSON/${encodeURIComponent(entityId)}`;
    if (transition !== undefined) url += `/${encodeURIComponent(transition)}`;
    const response = await axios.put<{ transactionId?: unknown } | undefined>(url, data, saving(ifMatch));
    const transactionId = response.data?.transactionId;
    return { transactionId: typeof transactionId === 'string' ? transactionId : '' };
  }
}
