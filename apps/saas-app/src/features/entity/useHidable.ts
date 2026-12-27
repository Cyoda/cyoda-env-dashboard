import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export interface Hidable {
  shown: boolean;
  hide(): void;
  show(): void;
  /** For the button that is there now: Hide in the panel, or the one that brings the panel back. */
  button: RefObject<HTMLButtonElement>;
}

/**
 * A panel that can be hidden. Hidden, it leaves all its room to what is beside it, and the button that brings
 * it back is somewhere else. So the focus goes from the one button to the other.
 */
export function useHidable(): Hidable {
  const [shown, setShown] = useState(true);
  const button = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  const set = useCallback((next: boolean) => {
    moved.current = true;
    setShown(next);
  }, []);
  const hide = useCallback(() => set(false), [set]);
  const show = useCallback(() => set(true), [set]);
  useEffect(() => {
    if (moved.current) button.current?.focus();
    moved.current = false;
  }, [shown]);
  return { shown, hide, show, button };
}
