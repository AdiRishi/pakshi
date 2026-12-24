import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";

interface SegmentsProps<Value extends string> {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: readonly { value: Value; label: string }[];
}

export function Segments<Value extends string>({
  label,
  value,
  onChange,
  options,
}: SegmentsProps<Value>) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={(next: Value) => onChange(next)}
      className="bg-mist flex flex-wrap rounded-lg p-0.5"
    >
      {options.map((option) => (
        <Radio.Root
          key={option.value}
          value={option.value}
          className="text-muted hover:text-ink data-checked:text-ink flex h-9 min-w-0 flex-auto cursor-pointer items-center justify-center rounded-md px-2 transition-colors duration-150 select-none data-checked:bg-white data-checked:font-medium data-checked:shadow-[0_0_0_1px_rgb(10_38_39/0.08),0_1px_2px_rgb(10_38_39/0.12)] lg:h-8"
        >
          <span className="truncate">{option.label}</span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
