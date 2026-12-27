import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { Typography } from 'antd';
import './PageHeading.scss';

export interface PageHeadingProps {
  /** The title of the browser tab. */
  title: string;
  children: ReactNode;
  className?: string;
}

/** Where the person is typing or answering: the focus stays there. */
const KEEPS_FOCUS = 'textarea, [contenteditable="true"], input:not([type="radio"]):not([type="checkbox"]), [role="dialog"]';

/**
 * The heading of a page. It names the browser tab, and takes the focus after a move to another page, so that
 * the keyboard and a screen reader go on there. After Back, or an address put in place, the focus is left alone.
 */
export function PageHeading({ title, children, className }: PageHeadingProps) {
  const ref = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const how = useNavigationType();

  useLayoutEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);

  useEffect(() => {
    if (how !== 'PUSH' || document.activeElement?.closest(KEEPS_FOCUS)) return;
    ref.current?.focus();
    // A change of the query alone is no other page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  return (
    <Typography.Title ref={ref} level={1} tabIndex={-1} className={className ? `page-heading ${className}` : 'page-heading'}>
      {children}
    </Typography.Title>
  );
}
