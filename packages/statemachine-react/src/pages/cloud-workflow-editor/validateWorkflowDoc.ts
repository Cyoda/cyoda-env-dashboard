/**
 * Pure validator for cloud workflow documents. Rules are spelled out in
 * docs/superpowers/specs/2026-04-17-cloud-workflow-editor-design.md §3.4.
 * In cyoda-go mode it also checks what cyoda-go refuses at import and a
 * person can easily get wrong in the forms (`cyoda help workflows`, IMPORT
 * REQUEST); the server checks the rest.
 */
import type { WorkflowDoc, ProcessorExecutionMode } from '../../gateways';
import {
  checkCyodaGoSchemaVersion,
  checkResponseTimeout,
  validateCyodaGoCondition,
} from '../../components/cloud-workflows/conditionCatalog';

export interface ValidationIssue {
  path: string;
  message: string;
}

const VALID_EXECUTION_MODES: ProcessorExecutionMode[] = ['SYNC', 'ASYNC_SAME_TX', 'ASYNC_NEW_TX'];
const CYODA_GO_EXECUTION_MODES: ProcessorExecutionMode[] = [...VALID_EXECUTION_MODES, 'COMMIT_BEFORE_DISPATCH'];

/** cyoda-go's limit for the names of workflows, states, transitions and processors. */
const CYODA_GO_MAX_NAME_BYTES = 256;
const encoder = new TextEncoder();
const tooLong = (name: string | undefined) => !!name && encoder.encode(name).length > CYODA_GO_MAX_NAME_BYTES;
const TOO_LONG = `Names are limited to ${CYODA_GO_MAX_NAME_BYTES} bytes.`;

export interface ValidateWorkflowDocOptions {
  /**
   * Apply the rules cyoda-go enforces at workflow import (schema version range,
   * criterion grammar, processors, schedules, name lengths).
   */
  cyodaGo?: boolean;
}

export function validateWorkflowDoc(doc: WorkflowDoc, opts: ValidateWorkflowDocOptions = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const go = !!opts.cyodaGo;

  if (!doc.version) issues.push({ path: '/version', message: 'Version is required.' });
  else if (go) {
    const versionError = checkCyodaGoSchemaVersion(doc.version);
    if (versionError) issues.push({ path: '/version', message: versionError });
  }
  if (go) issues.push(...validateCyodaGoCondition(doc.criterion, '/criterion'));
  if (!doc.name) issues.push({ path: '/name', message: 'Name is required.' });
  else if (go && tooLong(doc.name)) issues.push({ path: '/name', message: TOO_LONG });
  if (!doc.initialState) issues.push({ path: '/initialState', message: 'Initial state is required.' });

  const stateNames = Object.keys(doc.states ?? {});
  if (stateNames.length === 0) {
    issues.push({ path: '/states', message: 'At least one state is required.' });
  }
  if (stateNames.some((n) => n === '')) {
    issues.push({ path: '/states', message: 'State names cannot be empty.' });
  }
  if (go) {
    for (const n of stateNames) if (tooLong(n)) issues.push({ path: `/states/${n}`, message: TOO_LONG });
  }
  if (doc.initialState && !(doc.initialState in (doc.states ?? {}))) {
    issues.push({
      path: '/initialState',
      message: `Initial state "${doc.initialState}" does not exist.`,
    });
  }

  // Pre-compute the set of all transition names across the doc — needed for
  // scheduled-processor cross-references (rule 11b).
  const allTransitionNames = new Set<string>();
  for (const state of Object.values(doc.states ?? {})) {
    for (const t of state.transitions ?? []) {
      if (t.name) allTransitionNames.add(t.name);
    }
  }

  for (const [stateName, state] of Object.entries(doc.states ?? {})) {
    const transitions = state.transitions ?? [];
    const seenTransitionNames = new Set<string>();
    transitions.forEach((t, i) => {
      const tPath = `/states/${stateName}/transitions/${i}`;
      if (!t.name) issues.push({ path: `${tPath}/name`, message: 'Transition name is required.' });
      else if (go && tooLong(t.name)) issues.push({ path: `${tPath}/name`, message: TOO_LONG });
      if (!t.next) issues.push({ path: `${tPath}/next`, message: 'Transition target (next) is required.' });
      if (t.next && !(t.next in (doc.states ?? {}))) {
        issues.push({ path: `${tPath}/next`, message: `Target state "${t.next}" does not exist.` });
      }
      if (go) {
        issues.push(...validateCyodaGoCondition(t.criterion, `${tPath}/criterion`));
        const scheduled = t.schedule !== undefined && t.schedule !== null;
        if (scheduled && t.manual === true) {
          issues.push({ path: `${tPath}/manual`, message: 'A transition with a schedule fires by itself, so it cannot be manual.' });
        }
        // The cycle cyoda-go refuses that a new transition has by default.
        if (t.next === stateName && t.manual === false && !scheduled && !t.disabled && !t.criterion) {
          issues.push({
            path: `${tPath}/next`,
            message: 'An automatic transition back to its own state needs a criterion, or it repeats until cyoda-go stops it.',
          });
        }
      }
      if (typeof t.manual !== 'boolean') {
        issues.push({ path: `${tPath}/manual`, message: 'Transition "manual" must be boolean.' });
      }
      if (t.name) {
        if (seenTransitionNames.has(t.name)) {
          issues.push({ path: `${tPath}/name`, message: `Duplicate transition name "${t.name}".` });
        }
        seenTransitionNames.add(t.name);
      }

      const seenProcNames = new Set<string>();
      (t.processors ?? []).forEach((p, pi) => {
        const pPath = `${tPath}/processors/${pi}`;
        if (!p.name) issues.push({ path: `${pPath}/name`, message: 'Processor name is required.' });
        else if (go && tooLong(p.name)) issues.push({ path: `${pPath}/name`, message: TOO_LONG });
        const modes = go ? CYODA_GO_EXECUTION_MODES : VALID_EXECUTION_MODES;
        if (p.executionMode && !modes.includes(p.executionMode)) {
          issues.push({ path: `${pPath}/executionMode`, message: `Invalid executionMode "${p.executionMode}".` });
        }
        if (go) {
          if (p.type && p.type !== 'externalized') {
            issues.push({
              path: `${pPath}/type`,
              message: `cyoda-go runs "externalized" processors only (got "${p.type}"). To fire a transition later, give it a schedule.`,
            });
          }
          if (p.startNewTxOnDispatch === true && p.executionMode !== 'COMMIT_BEFORE_DISPATCH') {
            issues.push({
              path: `${pPath}/startNewTxOnDispatch`,
              message: 'Start a new transaction on dispatch only goes with the execution mode COMMIT_BEFORE_DISPATCH.',
            });
          }
          const timeout = checkResponseTimeout((p.config as { responseTimeoutMs?: unknown } | undefined)?.responseTimeoutMs);
          if (timeout) issues.push({ path: `${pPath}/config/responseTimeoutMs`, message: timeout });
        } else if (p.type === 'scheduled') {
          const cfg = (p.config ?? {}) as { delayMs?: number; transition?: string };
          if (!cfg.delayMs || cfg.delayMs <= 0) {
            issues.push({ path: `${pPath}/config/delayMs`, message: 'delayMs must be > 0.' });
          }
          if (!cfg.transition || !allTransitionNames.has(cfg.transition)) {
            issues.push({
              path: `${pPath}/config/transition`,
              message: `Scheduled transition "${cfg.transition ?? ''}" not found in workflow.`,
            });
          }
        }
        // cyoda-go allows two processors of one name on a transition.
        if (p.name && !go) {
          if (seenProcNames.has(p.name)) {
            issues.push({ path: `${pPath}/name`, message: `Duplicate processor name "${p.name}".` });
          }
          seenProcNames.add(p.name);
        }
      });
    });
  }

  return issues;
}
