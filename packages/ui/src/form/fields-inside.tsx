import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from "@ui-sdk/react/field";
import type { ReactNode } from "react";

import { TheirChange, type FieldProps } from "./field.tsx";

interface FieldsInsideProps extends Pick<
  FieldProps<never>,
  "label" | "hint" | "error" | "isDisabled" | "onTakeTheirs"
> {
  children: ReactNode;
}

/** A field whose value has parts with inputs of their own, such as an address. */
export const FieldsInside = ({
  label,
  hint,
  error,
  isDisabled = false,
  onTakeTheirs,
  children,
}: FieldsInsideProps) => (
  <FieldSet disabled={isDisabled}>
    <FieldLegend>{label}</FieldLegend>
    {hint !== undefined && <FieldDescription>{hint}</FieldDescription>}
    {error !== undefined && (
      <p role="alert" className="text-destructive">
        {error}
      </p>
    )}
    <TheirChange onTakeTheirs={onTakeTheirs} />
    <FieldGroup>{children}</FieldGroup>
  </FieldSet>
);
