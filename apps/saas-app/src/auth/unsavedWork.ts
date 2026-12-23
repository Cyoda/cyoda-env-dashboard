/** What a page would lose if the person logged out now. */
export interface UnsavedWork {
  /** Fields changed or with invalid input, and changes left to redo. */
  count: number;
  /** There is JSON text that was not taken over yet: the count does not tell it all. */
  json: boolean;
  /** What the changes are to, such as "shipment.1 e1". */
  of: string;
}

const sources = new Set<() => UnsavedWork | undefined>();

/**
 * A page tells the logout what it would lose. The source is asked when the
 * logout asks; it gives nothing when there is nothing. Gives the way to stop.
 */
export function reportUnsavedWork(source: () => UnsavedWork | undefined): () => void {
  const entry = () => source();
  sources.add(entry);
  return () => {
    sources.delete(entry);
  };
}

/** What the pages would lose now. */
export function unsavedWork(): UnsavedWork[] {
  const out: UnsavedWork[] = [];
  for (const source of sources) {
    const work = source();
    if (work !== undefined) out.push(work);
  }
  return out;
}

/** What the logout confirmation says about it. */
export function unsavedWorkText(work: UnsavedWork): string {
  if (work.json) return `You have your unsaved changes to ${work.of}. Logging out discards them.`;
  const one = work.count === 1;
  return `You have ${work.count} unsaved ${one ? 'change' : 'changes'} to ${work.of}. Logging out discards ${one ? 'it' : 'them'}.`;
}
