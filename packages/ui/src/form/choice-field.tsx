import { Checkbox, CheckboxGroup, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@ui-sdk/react/select";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import type { ReactNode } from "react";

import { useUi } from "../app/context.ts";
import { Field, frameOf, type FieldProps } from "./field.tsx";

export interface Choice<Value extends string = string> {
  readonly value: Value;
  readonly label: string;
}

interface SelectFieldProps<Value extends string> extends FieldProps<Value | null> {
  choices: readonly Choice<Value>[];
  /** Lets somebody choose nothing, and says what that means, such as "All". */
  none?: string;
}

/** One of several, in a list that opens. */
export function SelectField<Value extends string>({
  choices,
  none,
  ...field
}: SelectFieldProps<Value>) {
  const { texts } = useUi();
  const nothing = none === undefined ? [] : [{ value: "", label: none }];
  return (
    <Field {...frameOf(field)}>
      <Select
        items={[...nothing, ...choices]}
        value={field.value ?? (none === undefined ? null : "")}
        onValueChange={(chosen) =>
          field.onChange(choices.find(({ value }) => value === chosen)?.value ?? null)
        }
        placeholder={texts.form.choose}
        presentation="auto"
      >
        <SelectTrigger aria-required={field.isRequired}>
          <SelectValue className="min-w-0 truncate" />
        </SelectTrigger>
        <SelectContent />
      </Select>
    </Field>
  );
}

interface RadioFieldProps<Value extends string> extends FieldProps<Value | null> {
  choices: readonly (Choice<Value> & { readonly hint?: ReactNode })[];
}

/** One of a few that somebody should see side by side. */
export const RadioField = <Value extends string>({ choices, ...field }: RadioFieldProps<Value>) => (
  <Field {...frameOf(field)}>
    <RadioGroup<Value>
      value={field.value}
      onValueChange={(value) => field.onChange(value)}
      required={field.isRequired}
      // The focus goes here if this is the first field that needs attention, clear of the bar that saves.
      {...(field.error !== undefined && { tabIndex: -1, className: "scroll-mb-24" })}
    >
      {choices.map(({ value, label, hint }) => (
        <label key={value}>
          <Radio value={value}>
            <RadioIndicator />
          </Radio>
          <span>
            {label}
            {hint !== undefined && <span className="text-muted-foreground block">{hint}</span>}
          </span>
        </label>
      ))}
    </RadioGroup>
  </Field>
);

/** A yes or no that counts when the form is saved. */
export const CheckField = (field: FieldProps<boolean>) => (
  <Field {...frameOf(field)} isInline>
    <Checkbox
      checked={field.value}
      onCheckedChange={(value) => field.onChange(value === true)}
      className="mt-0.5"
    >
      <CheckboxIndicator />
    </Checkbox>
  </Field>
);

/** A yes or no that counts at once. */
export const SwitchField = (field: FieldProps<boolean>) => (
  <Field {...frameOf(field)} isInline>
    <Switch checked={field.value} onCheckedChange={(value) => field.onChange(value)}>
      <SwitchThumb />
    </Switch>
  </Field>
);

interface ChecksFieldProps<Value extends string> extends FieldProps<readonly Value[]> {
  choices: readonly Choice<Value>[];
}

/** Any number of a few. */
export const ChecksField = <Value extends string>({
  choices,
  ...field
}: ChecksFieldProps<Value>) => (
  <Field {...frameOf(field)}>
    <CheckboxGroup<Value>
      value={[...field.value]}
      onValueChange={(value) => field.onChange(value)}
      className="grid gap-2"
    >
      {choices.map(({ value, label }) => (
        <label key={value}>
          <Checkbox value={value}>
            <CheckboxIndicator />
          </Checkbox>
          {label}
        </label>
      ))}
    </CheckboxGroup>
  </Field>
);
