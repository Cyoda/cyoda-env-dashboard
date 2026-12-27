import { useEffect, useId, useRef } from 'react';
import { Segmented } from 'antd';

export interface Choice<T extends string> {
  label: string;
  value: T;
  /** It cannot be chosen now; the reason. */
  off?: string;
}

export interface ChoiceSwitchProps<T extends string> {
  /** The name of the group. */
  label: string;
  value: T;
  choices: Choice<T>[];
  /** Called for a choice that is off too: the caller says why, or leads to the problem. */
  onChange(value: T): void;
}

/**
 * A switch whose choices may be off. One that is off stays operable: it says aria-disabled and carries the
 * reason, as its description and as its title, and pressing it explains.
 */
export function ChoiceSwitch<T extends string>({ label, value, choices, onChange }: ChoiceSwitchProps<T>) {
  const group = useRef<HTMLSpanElement>(null);
  const reasonId = useId();
  useEffect(() => {
    group.current?.querySelectorAll<HTMLInputElement>('input[type="radio"]').forEach((radio, i) => {
      if (choices[i]?.off !== undefined) {
        radio.setAttribute('aria-disabled', 'true');
        radio.setAttribute('aria-describedby', `${reasonId}-${i}`);
      } else {
        radio.removeAttribute('aria-disabled');
        radio.removeAttribute('aria-describedby');
      }
    });
  });
  return (
    <span ref={group}>
      <Segmented
        name={`${reasonId}-choice`}
        aria-label={label}
        value={value}
        onChange={(next) => onChange(next as T)}
        options={choices.map((choice) => ({ label: choice.label, value: choice.value, title: choice.off ?? choice.label }))}
      />
      {choices.map(
        (choice, i) =>
          choice.off !== undefined && (
            <span key={choice.value} id={`${reasonId}-${i}`} hidden>
              {choice.off}
            </span>
          ),
      )}
    </span>
  );
}
