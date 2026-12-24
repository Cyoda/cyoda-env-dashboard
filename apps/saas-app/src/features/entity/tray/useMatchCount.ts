import { useEffect, useRef, useState } from 'react';
import { countMatching } from '../../../api/entityStats';
import type { ModelRef, QueryCondition } from '../../../api/workflows/workflowDocTypes';

/** The pause after the last change of the conditions before they are counted. */
export const COUNT_PAUSE = 300;
/** Longer than this without an answer, and the number is not known. */
export const COUNT_LIMIT = 10_000;

export type MatchCount = { state: 'counting' } | { state: 'known'; count: number } | { state: 'unknown' };

const COUNTING: MatchCount = { state: 'counting' };

/**
 * The number of the model's entities that meet the condition. Asked once per condition, after a pause;
 * the answer for a condition that has changed since is dropped. A failure, or no answer in 10 s,
 * leaves it unknown; an answer that comes later is still taken.
 */
export function useMatchCount(modelRef: ModelRef | undefined, condition: QueryCondition): MatchCount {
  // The condition as it is sent: numbers keep their digits. Equal text, equal question.
  const asked = JSON.stringify(condition);
  const [result, setResult] = useState<{ for: string; count: MatchCount }>();
  // Sent as it is, not read back from the text. Set before the count's effect runs, as effects run in order.
  const latest = useRef(condition);
  useEffect(() => {
    latest.current = condition;
  }, [condition]);
  const entityName = modelRef?.entityName;
  const modelVersion = modelRef?.modelVersion;

  useEffect(() => {
    if (entityName === undefined || modelVersion === undefined) {
      setResult({ for: asked, count: { state: 'unknown' } });
      return undefined;
    }
    let current = true;
    const answer = (count: MatchCount) => {
      if (current) setResult({ for: asked, count });
    };
    let limit: number | undefined;
    const pause = window.setTimeout(() => {
      limit = window.setTimeout(() => answer({ state: 'unknown' }), COUNT_LIMIT);
      countMatching({ entityName, modelVersion }, latest.current).then(
        (count) => {
          window.clearTimeout(limit);
          answer({ state: 'known', count });
        },
        () => {
          window.clearTimeout(limit);
          answer({ state: 'unknown' });
        },
      );
    }, COUNT_PAUSE);
    return () => {
      current = false;
      window.clearTimeout(pause);
      window.clearTimeout(limit);
    };
  }, [asked, entityName, modelVersion]);

  return result?.for === asked ? result.count : COUNTING;
}
