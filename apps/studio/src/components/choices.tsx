import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useEffect, useId, useRef } from "react";

interface ChoicesProps<Value extends string> {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: readonly { value: Value; label: string; help?: string }[];
}

/** One of a few, with a sentence about each. */
export function Choices<Value extends string>({
  label,
  value,
  onChange,
  options,
}: ChoicesProps<Value>) {
  const id = useId();
  return (
    <div className="grid grid-cols-1 gap-2">
      <p id={id} className="font-medium">
        {label}
      </p>
      <RadioGroup
        aria-labelledby={id}
        value={value}
        onValueChange={(next: Value) => onChange(next)}
        className="ring-line divide-line grid divide-y overflow-hidden rounded-xl ring-1 ring-inset"
      >
        {options.map((option) => (
          <Radio.Root
            key={option.value}
            value={option.value}
            className="data-checked:bg-accent-wash group flex cursor-pointer gap-3 px-4 py-3 text-left -outline-offset-2 transition-colors duration-150"
          >
            <span
              aria-hidden
              className="ring-control bg-raised group-data-checked:ring-accent mt-0.5 size-5 shrink-0 rounded-full ring-1 ring-inset group-data-checked:ring-[6px]"
            />
            <span>
              <span className="font-medium">{option.label}</span>
              {option.help && (
                <span className="text-muted-foreground block text-sm text-pretty">
                  {option.help}
                </span>
              )}
            </span>
          </Radio.Root>
        ))}
      </RadioGroup>
    </div>
  );
}

/** One of a few short words, side by side. */
export function Segments<Value extends string>({
  label,
  value,
  onChange,
  options,
}: Omit<ChoicesProps<Value>, "options"> & {
  options: readonly { value: Value; label: string; count?: number | undefined }[];
}) {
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
          {option.count !== undefined && <span className="">{option.count}</span>}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
