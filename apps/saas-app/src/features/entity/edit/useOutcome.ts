import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getInstancesGateway } from '../../../api/instances';
import type { Json } from '../lib/json';
import type { Version } from '../lib/versions';
import { clockText, dayKey, whenText } from '../timeline/format';
import { useCheckSaved, type SaveResult, type SavedCheck } from './useSave';

/** What a save that did not go through left: the result, and the transition it named. */
export type Outcome =
  | { result: Exclude<SaveResult, { kind: 'saved' }>; transition?: string; note?: string }
  | undefined;

export type Checked = { state: 'checking' } | { state: 'failed' } | (SavedCheck & { state: 'done' });

/** The newest version, as loaded to try again on it. */
export interface Latest {
  data: Json;
  transactionId: string;
  state?: string;
}

/** The sentences that differ between saving changes and firing a transition. */
export interface OutcomeWords {
  /** After somebody else saved: what is kept. */
  kept?: string;
  /** Part of it may have gone through. */
  partly: string;
  /** No answer that tells. */
  unknown: string;
  /** No newer version after an unknown outcome. */
  again: string;
  /** Added to cyoda-go's reason when it does not find the transition. */
  notFound?: string;
}

export const SAVE_WORDS: OutcomeWords = {
  kept: 'Your changes are kept.',
  partly: 'Part of your save may be in it.',
  unknown: 'It is not known whether this was saved.',
  again: 'You can save again.',
  notFound: 'Your changes may have moved the entity to another workflow.',
};

/** "10:31" today, "2 Dec 10:31" on another day. */
function atTime(time: string): string {
  return dayKey(time) === dayKey(new Date().toISOString()) ? clockText(time) : whenText(time);
}

/** "ada saved version 9 at 10:31, after you opened this one." */
export function savedSince(version: Version | undefined): string {
  if (version === undefined) return 'Somebody saved this entity after you opened it.';
  return `${version.person ?? 'Somebody'} saved version ${version.number} at ${atTime(version.time)}, after you opened this one.`;
}

/** cyoda-go's reason for a refusal, with what it may mean. */
export function refusalText(result: Extract<SaveResult, { kind: 'refused' }>, words: OutcomeWords): string {
  return result.code === 'TRANSITION_NOT_FOUND' && words.notFound !== undefined ? `${result.detail} ${words.notFound}` : result.detail;
}

/**
 * The state of what came of a save: its outcome, the check after an unknown
 * one, and loading the newest version to go on from it.
 */
export function useOutcome(entityId: string) {
  const client = useQueryClient();
  const checkSaved = useCheckSaved(entityId);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const [outcome, setOutcome] = useState<Outcome>();
  const [checked, setChecked] = useState<Checked>();
  const [latestFailed, setLatestFailed] = useState(false);
  // The newest version is on its way: nothing is sent meanwhile.
  const [loadingLatest, setLoadingLatest] = useState(false);

  const clear = useCallback(() => {
    setOutcome(undefined);
    setChecked(undefined);
    setLatestFailed(false);
  }, []);

  /**
   * After an unknown outcome: is there a newer version? `onFound` when the
   * newest one is by this person and holds exactly what was sent.
   */
  const check = async (loaded: string, sent: Json, onFound: (transactionId: string) => void) => {
    setChecked({ state: 'checking' });
    try {
      const found = await checkSaved(loaded, sent);
      if (!live.current) return;
      if (found.kind === 'mine' && found.same && found.version.transactionId !== undefined) {
        onFound(found.version.transactionId);
        return;
      }
      setChecked({ state: 'done', ...found });
    } catch {
      if (live.current) setChecked({ state: 'failed' });
    }
  };

  /** The newest version, also for the page. Undefined when it cannot be loaded; the outcome then says so. */
  const loadLatest = async (): Promise<Latest | undefined> => {
    setLatestFailed(false);
    setLoadingLatest(true);
    try {
      const latest = await getInstancesGateway().load(entityId, { muteErrors: true });
      const transactionId = latest.meta?.transactionId;
      if (transactionId === undefined) throw new Error('The newest version has no transaction id.');
      client.setQueryData(['entity', entityId, 'latest'], latest);
      if (!live.current) return undefined;
      setOutcome(undefined);
      setChecked(undefined);
      return { data: (latest.data ?? {}) as Json, transactionId, state: latest.meta?.state };
    } catch {
      if (live.current) setLatestFailed(true);
      return undefined;
    } finally {
      if (live.current) setLoadingLatest(false);
    }
  };

  // Unknown, and no check has found that nothing newer is there: sending again could do it twice.
  const unknownUnchecked = outcome?.result.kind === 'unknown' && !(checked?.state === 'done' && checked.kind === 'none');
  // Somebody saved first, or a check found a newer version: the newest version comes before trying again.
  const found = checked?.state === 'done' && checked.kind !== 'none' ? checked.version : undefined;
  const behind =
    outcome?.result.kind === 'stale' ||
    (outcome?.result.kind === 'not sent' && outcome.result.reason === 'newer version') ||
    found !== undefined;
  // Why sending is off until then: the version to review against, as its button names it.
  let behindText: string | undefined;
  if (behind || loadingLatest) {
    const by = outcome?.result.kind === 'stale' ? outcome.result.by : found;
    behindText = by === undefined ? 'Review against the newest version first.' : `Review against version ${by.number} first.`;
  }

  return { live, outcome, setOutcome, checked, latestFailed, loadingLatest, clear, check, loadLatest, unknownUnchecked, behind, behindText };
}
