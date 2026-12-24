import { utcText, whenText } from './time';

/** A time in the browser's zone, with UTC in the tooltip. Text that is no time shows as it is. */
export function LocalTime({ value }: { value: string }) {
  return (
    <time dateTime={value} title={utcText(value)}>
      {whenText(value)}
    </time>
  );
}
