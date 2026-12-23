import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { Check } from "lucide-react";
import { useId } from "react";

interface CheckboxProps {
  label: string;
  help?: string | undefined;
  checked: boolean;
  disabled?: boolean;
  invalid?: boolean;
  onChange: (checked: boolean) => void;
}

export function Checkbox({
  label,
  help,
  checked,
  disabled = false,
  invalid = false,
  onChange,
}: CheckboxProps) {
  const id = useId();
  return (
    <div className="flex gap-3">
      <BaseCheckbox.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next)}
        aria-invalid={invalid}
        aria-describedby={help ? `${id}-help` : undefined}
        className="ring-control data-checked:bg-river data-checked:ring-river aria-invalid:ring-danger mt-px grid size-5 shrink-0 cursor-pointer place-items-center rounded-md bg-white text-white ring-1 transition-colors duration-150 ring-inset aria-invalid:ring-2 data-disabled:cursor-default data-disabled:opacity-50 lg:size-4.5"
      >
        <BaseCheckbox.Indicator>
          <Check aria-hidden strokeWidth={3} className="size-3.5" />
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      <div className={disabled ? "text-muted" : undefined}>
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        {help && (
          <p id={`${id}-help`} className="text-muted text-pretty">
            {help}
          </p>
        )}
      </div>
    </div>
  );
}
