import { Field as BaseField, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/react/field";
import type { ReactNode } from "react";

import { Button } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";
import type { FormField } from "./use-form.ts";

/**
 * What every field takes. In a form, `{...form.field("title")}` gives all of it except the texts.
 * Outside of one, `value` and `onChange` are enough.
 */
export interface FieldProps<Value> extends FormField<Value> {
  label: string;
  hint?: ReactNode;
  isDisabled?: boolean;
  /** Only for a field that stands alone, such as a search. The label is still read out. */
  isLabelHidden?: boolean;
}

interface FrameProps extends Omit<FieldProps<never>, "value" | "onChange"> {
  children: ReactNode;
  /** With the control in front of its label, as a checkbox has it. */
  isInline?: boolean;
}

/** A control with its label, its hint and what is wrong with it. */
export function Field({
  label,
  hint,
  error,
  isRequired = false,
  isDisabled = false,
  isLabelHidden = false,
  isInline = false,
  onTakeTheirs,
  children,
}: FrameProps) {
  const labelPart = (
    <FieldLabel
      className={isLabelHidden ? "sr-only" : isInline ? "text-sm font-normal" : undefined}
      data-needed={isRequired || undefined}
    >
      {label}
    </FieldLabel>
  );
  return (
    <BaseField invalid={error === undefined ? undefined : true} disabled={isDisabled}>
      {isInline ? (
        <div className="flex items-start gap-1.5">
          {children}
          {labelPart}
        </div>
      ) : (
        <>
          {labelPart}
          {children}
        </>
      )}
      {hint !== undefined && <FieldDescription>{hint}</FieldDescription>}
      {error !== undefined && <FieldError match>{error}</FieldError>}
      <TheirChange onTakeTheirs={onTakeTheirs} />
    </BaseField>
  );
}

/** Says that a colleague changed the same field meanwhile, and lets somebody take what they saved. */
export function TheirChange({ onTakeTheirs }: Pick<FormField<never>, "onTakeTheirs">) {
  const { texts } = useUi();
  return (
    onTakeTheirs && (
      <div className="text-warning flex flex-wrap items-center gap-x-3 gap-y-1">
        {texts.form.changedByOthers}
        <Button label={texts.form.takeTheirs} onAction={onTakeTheirs} />
      </div>
    )
  );
}

/** Splits what the frame shows from what the control needs. */
export const frameOf = <Value,>({
  label,
  hint,
  error,
  isRequired,
  isDisabled,
  isLabelHidden,
  onTakeTheirs,
}: FieldProps<Value>) => ({
  label,
  hint,
  error,
  isRequired,
  isDisabled,
  isLabelHidden,
  onTakeTheirs,
});
