import clsx from "clsx";
import { useId, type ReactNode } from "react";

import type { FieldProps } from "../components/field.tsx";

/** A field with several controls in it. Its label names all of them together. */
export function Group({ label, help, error, children }: FieldProps & { children: ReactNode }) {
  const id = useId();
  const note = error ?? help;
  return (
    <fieldset
      aria-labelledby={id}
      aria-describedby={note ? `${id}-note` : undefined}
      // Focus goes here if this is the first field that needs attention.
      {...(error !== undefined && { "data-invalid": true, tabIndex: -1 })}
      className="grid min-w-0 grid-cols-1 gap-1.5 rounded-lg"
    >
      <div className="flex">
        <p id={id} className="font-medium">
          {label}
        </p>
      </div>
      <div>{children}</div>
      {note && (
        <p
          id={`${id}-note`}
          className={clsx(
            "text-sm text-pretty",
            error === undefined ? "text-muted-foreground" : "text-danger",
          )}
        >
          {note}
        </p>
      )}
    </fieldset>
  );
}
