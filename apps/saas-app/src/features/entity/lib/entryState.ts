/**
 * What the entity's history entry keeps for the way back to Instances: `from` (the search it was opened from)
 * and `picks` (the ticked values, as text). Both are plain, so history takes them as they are. Without them,
 * undefined.
 */
export function keptEntryState(state: unknown): { from?: unknown; picks?: unknown } | undefined {
  if (typeof state !== 'object' || state === null) return undefined;
  const { from, picks } = state as Record<string, unknown>;
  if (from === undefined && picks === undefined) return undefined;
  return { ...(from !== undefined && { from }), ...(picks !== undefined && { picks }) };
}
