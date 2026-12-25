import { decimalsOf } from "@repo/definition";
import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement,
} from "@ui-sdk/react/number-input";

import { useUi } from "../app/context.ts";
import { Field, frameOf, type FieldProps } from "./field.tsx";

interface NumberFieldProps extends FieldProps<number | null> {
  min?: number;
  max?: number;
  decimals?: number;
  /** What stands behind the number, such as "kg". */
  unit?: string;
  /** Buttons for one more and one less, for small numbers such as a quantity. */
  hasSteps?: boolean;
}

export function NumberField({
  min,
  max,
  decimals = 0,
  unit,
  hasSteps = false,
  ...field
}: NumberFieldProps) {
  const { language, texts } = useUi();
  return (
    <Field {...frameOf(field)}>
      <div className="flex items-center gap-2">
        <NumberInput
          value={field.value}
          onValueChange={(value) => field.onChange(value)}
          min={min}
          max={max}
          step={1 / 10 ** decimals}
          locale={language}
          format={{ maximumFractionDigits: decimals }}
          className={hasSteps ? undefined : "w-28"}
        >
          <NumberInputGroup>
            {hasSteps && <NumberInputDecrement aria-label={texts.form.less(field.label)} />}
            <NumberInputControl aria-required={field.isRequired} />
            {hasSteps && <NumberInputIncrement aria-label={texts.form.more(field.label)} />}
          </NumberInputGroup>
        </NumberInput>
        {unit !== undefined && <span className="text-muted-foreground">{unit}</span>}
      </div>
    </Field>
  );
}

interface MoneyFieldProps extends FieldProps<number | null> {
  currency: string;
  /** In the smallest unit, like the value. */
  max?: number;
}

/** An amount in the smallest unit of its currency, such as pence. It is never a fraction. */
export function MoneyField({ currency, max, ...field }: MoneyFieldProps) {
  const { language } = useUi();
  const units = 10 ** decimalsOf(currency);
  return (
    <Field {...frameOf(field)}>
      <NumberInput
        value={field.value === null ? null : field.value / units}
        onValueChange={(value) => field.onChange(value === null ? null : Math.round(value * units))}
        min={0}
        max={max === undefined ? undefined : max / units}
        step={1 / units}
        largeStep={1}
        locale={language}
        format={{ style: "currency", currency, minimumFractionDigits: decimalsOf(currency) }}
        className="max-w-44"
      >
        <NumberInputGroup>
          <NumberInputControl aria-required={field.isRequired} />
        </NumberInputGroup>
      </NumberInput>
    </Field>
  );
}
