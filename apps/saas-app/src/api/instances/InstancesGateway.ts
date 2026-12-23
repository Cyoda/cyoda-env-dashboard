/**
 * What the Instances screens ask of cyoda-go. Implemented by HttpInstancesGateway.
 *
 * Spec: docs/superpowers/specs/2026-04-17-cloud-instances-design.md §3.2
 */
import type { ModelRef } from '../workflows/workflowDocTypes';

export interface EntitySummary {
  entityId: string;
  entityName: string;
  modelVersion: number;
  state: string;
  currentWorkflowName?: string;
  creationDate?: string;
  lastUpdateTime?: string;
  deleted?: boolean;
}

export interface EntityChange {
  transactionId: string;
  /** ISO-8601 timestamp. Mapped from cyoda-go's `timeOfChange` field. */
  timestamp: string;
  user?: string;
  changeType: 'CREATE' | 'UPDATE' | 'DELETE' | 'CREATED' | 'UPDATED';
  /** Number of fields changed in this transaction. From cyoda-go's `fieldsChangedCount`. */
  fieldsChangedCount?: number;
}

export interface AuditEvent {
  auditEventType: 'EntityChange' | 'StateMachine';
  /** StateMachine events only: unique per event. */
  eventId?: string;
  severity: 'INFO' | 'ERROR' | 'DEBUG' | 'WARN';
  utcTime: string;
  transactionId: string;
  actor?: { name?: string; externalId?: string };
  // StateMachine-only:
  state?: string;
  eventType?: string;
  details?: string;
  data?: unknown;
  // EntityChange-only:
  changeType?: 'CREATED' | 'UPDATED';
  changes?: { before?: Record<string, unknown>; after?: Record<string, unknown> };
}

export interface AuditEventsPage {
  items: AuditEvent[];
  hasNext: boolean;
  nextCursor?: string;
}

export interface InstancesPage {
  items: EntitySummary[];
  hasMore: boolean;
}
// No `totalCount` — neither `GET /entity/{name}/{ver}` nor `POST /search/direct/...`
// documents one. The UI shows "Showing N items" and uses `hasMore` for the Next-page button.

export interface EntityEnvelopeResponse {
  /** The pure entity body. */
  data: Record<string, unknown> | undefined;
  /** Lifecycle metadata: id, state, creationDate, lastUpdateTime, previousTransition. */
  meta: {
    id?: string;
    state?: string;
    creationDate?: string;
    lastUpdateTime?: string;
    previousTransition?: string;
    transactionId?: string;
    [key: string]: unknown;
  } | undefined;
}

export interface InstancesGateway {
  list(modelRef: ModelRef, opts: {
    /** Required for the unfiltered list path. Ignored when `entityIds` is set. */
    pageSize?: number;
    /** 1-indexed (verify at plan execution against the live API). Required for the unfiltered list path; ignored when `entityIds` is set. */
    pageNumber?: number;
    /** ≤100 entity IDs accepted; >100 throws TooManyEntityIdsError synchronously. */
    entityIds?: string[];
  }): Promise<InstancesPage>;

  search(modelRef: ModelRef, criterion: unknown, opts?: {
    limit?: number;
    pointInTime?: string;
  }): Promise<InstancesPage>;

  load(entityId: string, opts?: {
    pointInTime?: string;
    transactionId?: string;
    /** The caller shows a failure itself: no global notice. */
    muteErrors?: boolean;
  }): Promise<EntityEnvelopeResponse>;

  loadChanges(entityId: string, opts?: {
    pointInTime?: string;
    muteErrors?: boolean;
  }): Promise<EntityChange[]>;

  loadAuditEvents(entityId: string, opts?: {
    cursor?: string;
    limit?: number;
    severity?: 'INFO' | 'ERROR' | 'DEBUG' | 'WARN';
    /** Restrict events to a single transaction. */
    transactionId?: string;
    /** Restrict events to one kind; without it, cyoda answers both kinds. */
    eventType?: AuditEvent['auditEventType'];
    muteErrors?: boolean;
  }): Promise<AuditEventsPage>;

  /**
   * The names of the transitions a save can name from the entity's current
   * state, as the workflow cyoda-go selects for it has them. Automatic ones
   * are among them. Failures are not notified: the caller shows them.
   */
  loadTransitionNames(entityId: string): Promise<string[]>;

  /**
   * Saves the data, with a transition or without (the loopback). `ifMatch` is
   * the transactionId of the version the caller loaded: cyoda-go refuses the
   * save when somebody saved since. Numbers are written as the data holds them
   * (ExactNumber keeps every digit). Failures are not notified: the caller
   * shows them. Answers the transaction id of the save.
   */
  save(entityId: string, data: unknown, ifMatch: string, transition?: string): Promise<{ transactionId: string }>;

  /**
   * `ifMatch` is the transactionId of the version the caller loaded. cyoda-go
   * refuses the call when somebody saved since. Failures are not notified:
   * the caller shows them.
   */
  fireTransition(entityId: string, transition: string, body: unknown, ifMatch: string): Promise<void>;

  /**
   * Loopback update: PUT /entity/JSON/{entityId} with no transition path segment.
   * Saves the body in place; if an automated exit transition's criteria pass,
   * the engine drives the entity out of the current state on its own.
   */
  fireLoopback(entityId: string, body: unknown, ifMatch: string): Promise<void>;

  delete(entityId: string): Promise<void>;
}
