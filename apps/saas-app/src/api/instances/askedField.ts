/** A field to search by: its path as a search writes it, `[*]` for any list element, and its simple types. */
export interface AskedField {
  path: string;
  types: string[];
}
