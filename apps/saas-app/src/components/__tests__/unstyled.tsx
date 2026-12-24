import type { ReactNode } from 'react';
import { StyleProvider } from '@ant-design/cssinjs';

/**
 * For tests only: renders without antd's own styles, which it would put in the document as about 1,000 rules.
 * jsdom matches every rule for each element whose style a role query or a click looks at, again after every
 * change of the page, at some 15 ms an element. The component's own CSS stays, and with it what it hides.
 *
 * Use as `render(ui, { wrapper: Unstyled })`; a rerender keeps it.
 */
export function Unstyled({ children }: { children: ReactNode }) {
  return <StyleProvider mock="server">{children}</StyleProvider>;
}
