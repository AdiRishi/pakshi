import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";

import type { Choice } from "./choice-field.tsx";

interface SegmentsProps<Value extends string> {
  /** What somebody chooses between, such as "Width". It is only heard. */
  label: string;
  choices: readonly Choice<Value>[];
  value: Value;
  onChange: (value: Value) => void;
}

/** Two or three ways to look at the same thing. Nothing is saved with it. */
export const Segments = <Value extends string>({
  label,
  choices,
  value,
  onChange,
}: SegmentsProps<Value>) => (
  <SegmentedControl<Value>
    aria-label={label}
    value={value}
    onValueChange={(next) => {
      if (next !== null) onChange(next);
    }}
  >
    <SegmentedControlIndicator />
    {choices.map((choice) => (
      <SegmentedControlItem key={choice.value} value={choice.value}>
        {choice.label}
      </SegmentedControlItem>
    ))}
  </SegmentedControl>
);
