/** Where a page-wide key must be left alone. */

const TEXT_FIELDS = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/** The key goes to a field that takes text. */
export function inTextField(target: EventTarget | null): boolean {
  return Boolean((target as Element | null)?.closest?.(TEXT_FIELDS));
}

/** The key goes to a dialog. */
export function inDialog(target: EventTarget | null): boolean {
  return Boolean((target as Element | null)?.closest?.('[role="dialog"]'));
}

/** The element is in a tab, or another part, that is not shown. */
export function inHiddenTab(element: Element | null | undefined): boolean {
  return Boolean(element?.closest('[hidden], .ant-tabs-tabpane-hidden'));
}
