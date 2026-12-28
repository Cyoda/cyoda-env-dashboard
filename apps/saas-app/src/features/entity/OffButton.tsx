import { useId } from 'react';
import { Button, Tooltip } from 'antd';
import { usePressed } from './usePressed';

export interface OffButtonProps {
  label: string;
  /** Off: it does nothing, and keeps the focus (aria-disabled, not disabled). */
  off?: boolean;
  /** Why it is off, as its description and tooltip. */
  reason?: string;
  /** What it does, as its description and tooltip, where there is no reason to give. */
  hint?: string;
  /** A toggle: pressed or not. */
  on?: boolean;
  primary?: boolean;
  size?: 'small';
  onClick(): void;
  /** Pressed while it is off: explains by leading to the problem. */
  onRefuse?(): void;
}

/** A button that may be off, with the reason as its description and tooltip; also a toggle. */
export function OffButton({ label, off = false, reason, hint, on, primary = false, size, onClick, onRefuse }: OffButtonProps) {
  const text = reason ?? hint;
  const textId = useId();
  const pressed = usePressed();
  return (
    <>
      {/* The tooltip names its own popup on its child: the span keeps the button's description. */}
      <Tooltip title={text} placement={hint ? 'bottom' : 'top'} trigger={['hover', 'focus']}>
        <span>
          <Button
            type={primary && !off ? 'primary' : 'default'}
            size={size}
            aria-pressed={on}
            aria-disabled={off || undefined}
            aria-describedby={text ? textId : undefined}
            style={pressed(on === true, off)}
            onClick={off ? onRefuse : onClick}
          >
            {label}
          </Button>
        </span>
      </Tooltip>
      {text && (
        <span id={textId} hidden>
          {text}
        </span>
      )}
    </>
  );
}
