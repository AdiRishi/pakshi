import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useEffect, useRef } from "react";

interface SegmentsProps<Value extends string> {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: readonly { value: Value; label: string; count?: number | undefined }[];
}

/** One of a few short words, side by side. */
export function Segments<Value extends string>({
  label,
  value,
  onChange,
  options,
}: SegmentsProps<Value>) {
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // On a phone, the chosen one can be outside the screen.
    group.current
      ?.querySelector("[data-checked]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [value]);
  return (
    <RadioGroup
      ref={group}
      aria-label={label}
      value={value}
      onValueChange={(next: Value) => onChange(next)}
      className="-mx-1 flex max-w-full [scrollbar-width:none] gap-1 overflow-x-auto p-1"
    >
      {options.map((option) => (
        <Radio.Root
          key={option.value}
          value={option.value}
          className="text-muted-foreground hover:text-ink hover:bg-wash data-checked:bg-accent-wash data-checked:text-accent flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3 font-medium whitespace-nowrap transition-colors duration-150 select-none lg:h-8"
        >
          {option.label}
          {option.count !== undefined && <span>{option.count}</span>}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
