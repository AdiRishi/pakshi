import clsx from "clsx";
import type { ComponentProps } from "react";

import { controlClass, Field } from "./field.tsx";

type UnitFieldProps = Omit<ComponentProps<"input">, "id" | "className"> &
  Pick<ComponentProps<typeof Field>, "label" | "tag" | "help" | "error"> & { unit: string };

/** A number with its unit in view, such as a price in GBP or a rate in %. */
export function UnitField({ label, tag, help, error, unit, ...props }: UnitFieldProps) {
  return (
    <Field label={label} tag={tag} help={help} error={error}>
      {(control) => (
        <div className="relative">
          <input
            inputMode="decimal"
            autoComplete="off"
            {...props}
            {...control}
            className={clsx(controlClass, "pr-14 tabular-nums")}
          />
          <span
            aria-hidden
            className="text-muted pointer-events-none absolute inset-y-0 right-3 flex items-center"
          >
            {unit}
          </span>
        </div>
      )}
    </Field>
  );
}
