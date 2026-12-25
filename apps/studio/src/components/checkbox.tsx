import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import clsx from "clsx";
import { Check } from "lucide-react";
import { useId, type ReactNode } from "react";

interface CheckboxProps {
  label: ReactNode;
  help?: string | undefined;
  /** The whole width can be pressed, for a list to tick off. */
  isRow?: boolean;
  checked: boolean;
  disabled?: boolean;
  invalid?: boolean;
  onChange: (checked: boolean) => void;
}

export function Checkbox({
  label,
  help,
  isRow = false,
  checked,
  disabled = false,
  invalid = false,
  onChange,
}: CheckboxProps) {
  const id = useId();
  return (
    <div className={clsx("relative flex gap-3", isRow && "hover:bg-wash rounded-lg py-3.5 pl-2")}>
      <BaseCheckbox.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next)}
        aria-invalid={invalid}
        aria-describedby={help ? `${id}-help` : undefined}
        className="ring-control data-checked:bg-action data-checked:ring-action aria-invalid:ring-danger bg-raised text-action-ink relative z-1 mt-px grid size-5.5 shrink-0 cursor-pointer place-items-center rounded-md ring-1 transition-colors duration-150 ring-inset aria-invalid:ring-2 data-disabled:cursor-default data-disabled:opacity-50 lg:size-5"
      >
        <BaseCheckbox.Indicator>
          <Check aria-hidden strokeWidth={3} className="size-3.5" />
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      <div className={disabled ? "text-muted-foreground" : undefined}>
        <label
          htmlFor={id}
          className={clsx(isRow && "cursor-pointer after:absolute after:inset-0")}
        >
          {label}
        </label>
        {help && (
          <p id={`${id}-help`} className="text-muted-foreground text-sm text-pretty">
            {help}
          </p>
        )}
      </div>
    </div>
  );
}
