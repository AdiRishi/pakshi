import { decimalsOf, moneyText, numberText } from "@repo/definition/values";
import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement,
} from "@ui-sdk/react/number-input";

import { useUi } from "../app/context.ts";
import { Field, frameOf, type FieldProps } from "./field.tsx";
import { Unreadable } from "./unreadable.tsx";
import { useHasLeft } from "./use-has-left.ts";

interface LimitsProps {
  value: number | null;
  min?: number | undefined;
  max?: number | undefined;
  write: (value: number) => string;
  isShown: boolean;
}

/** Says that a number is too small or too large. ui-sdk would put another one in its place. */
function Limits({ value, min = -Infinity, max = Infinity, write, isShown }: LimitsProps) {
  const { texts } = useUi();
  if (value === null || (value >= min && value <= max)) return null;
  return (
    <Unreadable isShown={isShown}>
      {value < min ? texts.form.atLeast(write(min)) : texts.form.atMost(write(max))}
    </Unreadable>
  );
}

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
  const { hasLeft, onBlur } = useHasLeft();
  const { value } = field;
  return (
    <Field {...frameOf(field)}>
      <div className="flex items-center gap-2" onBlur={onBlur}>
        <NumberInput
          value={value}
          onValueChange={(next) => field.onChange(next)}
          step={1 / 10 ** decimals}
          locale={language}
          format={{ maximumFractionDigits: decimals }}
          className={hasSteps ? undefined : "w-28"}
        >
          <NumberInputGroup>
            {hasSteps && (
              <NumberInputDecrement
                aria-label={texts.form.less(field.label)}
                disabled={value !== null && min !== undefined && value <= min}
              />
            )}
            <NumberInputControl aria-required={field.isRequired} />
            {hasSteps && (
              <NumberInputIncrement
                aria-label={texts.form.more(field.label)}
                disabled={value !== null && max !== undefined && value >= max}
              />
            )}
          </NumberInputGroup>
        </NumberInput>
        {unit !== undefined && <span className="text-muted-foreground">{unit}</span>}
      </div>
      <Limits
        value={value}
        min={min}
        max={max}
        write={(limit) => numberText(limit, language, decimals)}
        isShown={hasLeft}
      />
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
  const { hasLeft, onBlur } = useHasLeft();
  const units = 10 ** decimalsOf(currency);
  return (
    <Field {...frameOf(field)}>
      <NumberInput
        value={field.value === null ? null : field.value / units}
        onValueChange={(value) => field.onChange(value === null ? null : Math.round(value * units))}
        step={1 / units}
        largeStep={1}
        locale={language}
        format={{ style: "currency", currency, minimumFractionDigits: decimalsOf(currency) }}
        className="max-w-44"
        onBlur={onBlur}
      >
        <NumberInputGroup>
          <NumberInputControl aria-required={field.isRequired} />
        </NumberInputGroup>
      </NumberInput>
      <Limits
        value={field.value}
        min={0}
        max={max}
        write={(limit) => moneyText(limit, currency, language)}
        isShown={hasLeft}
      />
    </Field>
  );
}
