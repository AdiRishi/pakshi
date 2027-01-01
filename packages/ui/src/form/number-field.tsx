import {
  type AmountReading,
  type DecimalReading,
  decimalsOf,
  decimalText,
  editableNumber,
  moneyFormat,
  moneyText,
  numberIn,
  numberText,
  plainNumber,
  readAmount,
  readDecimal,
  shortest,
  unitsIn,
  wholeOf,
} from "@repo/definition/numbers";
import { math } from "@repo/definition/numbers/site";
import { useFieldControl } from "@ui-sdk/react/field";
import { usePart, usePrimitive } from "@ui-sdk/react/primitive";
import { use } from "react";

import { useUi } from "../app/context.ts";
import { Field, frameOf, type FieldProps } from "./field.tsx";
import { numberInput, type NumberFormat, type Said } from "./number-input.ts";
import { DiscardsContext, Unreadable } from "./unreadable.tsx";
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

const problemOf = (read: DecimalReading | AmountReading): Said => {
  if (read.state === "empty") return { value: null };
  if (read.state === "partial") return { problem: "partial" };
  return {
    problem: read.state === "invalid" && read.why === "precision" ? "precision" : "unreadable",
  };
};

/** An iPhone has no minus on its keyboards for numbers, and Android has none on that for decimals. */
function keyboardFor(decimals: number, allowsNegative: boolean) {
  if (!allowsNegative) return decimals ? "decimal" : "numeric";
  return /iPhone|iPod/u.test(navigator.userAgent) ? "text" : "numeric";
}

interface NumberInputProps {
  /** Plain digits with a point, which every amount and number has exactly. */
  value: string | null;
  onChange: (value: string | null) => void;
  format: NumberFormat;
  decimals: number;
  allowsNegative: boolean;
  /** What to write instead of a text that is no number. */
  example: string;
  isRequired: boolean | undefined;
  /** Not while somebody is still typing. */
  isShown: boolean;
  className?: string | undefined;
  /** What the buttons beside the input are called. */
  steps?: { readonly less: string; readonly more: string } | undefined;
  unit?: string | undefined;
}

/** The input of a field for a number, with what is wrong with its text. */
function NumberInput({
  value,
  onChange,
  format,
  decimals,
  allowsNegative,
  example,
  isRequired,
  isShown,
  className,
  steps,
  unit,
}: NumberInputProps) {
  const { texts } = useUi();
  const discards = use(DiscardsContext);
  const field = useFieldControl();
  const input = usePrimitive(numberInput, {
    value,
    onValueChange: (next) => onChange(next),
    format: { ...format, key: `${discards} ${format.key}` },
    disabled: field?.disabled ?? false,
  });
  const why = (problem: "partial" | "precision" | "unreadable") => {
    if (problem !== "precision") return texts.form.notNumber(example);
    return decimals ? texts.form.tooPrecise(decimals) : texts.form.wholeNumber;
  };
  const control = usePart(
    input,
    "control",
    {},
    {
      inputMode: keyboardFor(decimals, allowsNegative),
      "aria-required": isRequired,
      render: (props) => <input {...(field ? field.props(props) : props)} />,
    },
    "input",
  );
  const less = usePart(input, "decrement", {}, { "aria-label": steps?.less }, "button");
  const more = usePart(input, "increment", {}, { "aria-label": steps?.more }, "button");
  const group = usePart(
    input,
    "group",
    {},
    {
      className,
      children: (
        <>
          {steps && less}
          {control}
          {steps && more}
        </>
      ),
    },
    "div",
  );
  return usePart(
    input,
    "root",
    {},
    {
      children: ({ problem }) => (
        <>
          <div className="flex items-center gap-2">
            {group}
            {unit !== undefined && <span className="text-muted-foreground">{unit}</span>}
          </div>
          {problem && <Unreadable isShown={isShown}>{why(problem)}</Unreadable>}
        </>
      ),
    },
    "div",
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
  min = -Infinity,
  max = Infinity,
  decimals = 0,
  unit,
  hasSteps = false,
  ...field
}: NumberFieldProps) {
  const { language, texts } = useUi();
  const { hasLeft, onBlur } = useHasLeft();
  const { value } = field;
  const format: NumberFormat = {
    key: `${language} ${decimals}`,
    read: (text) => {
      const read = readDecimal(text, { source: "localized", locale: language, decimals });
      return read.state === "valid" ? { value: plainNumber(read.value) } : problemOf(read);
    },
    write: (digits) => editableNumber(Number(digits), language),
    take: (given) => {
      const read = readDecimal(String(given), { source: "canonical", decimals });
      return read.state === "valid" ? plainNumber(read.value) : undefined;
    },
    step: (digits, direction, isLarge) => {
      const lasts = math
        .exact(digits ?? "0")
        .times(10 ** decimals)
        .rounded("half-up")
        .plus(direction * (isLarge ? 10 : 1)).fitting;
      const next = lasts === undefined ? undefined : numberIn(decimalText(lasts, decimals));
      // A number that can't be counted in its last decimal has no next one.
      return next === undefined ? (digits ?? "0") : plainNumber(Math.min(max, Math.max(min, next)));
    },
    isAtBound: (digits, direction) =>
      digits !== null && (direction > 0 ? Number(digits) >= max : Number(digits) <= min),
  };
  return (
    <Field {...frameOf(field)}>
      <div onBlur={onBlur}>
        <NumberInput
          value={value === null ? null : plainNumber(value)}
          onChange={(digits) => field.onChange(digits === null ? null : Number(digits))}
          format={format}
          decimals={decimals}
          allowsNegative={min < 0}
          example={editableNumber(decimals ? 1250.5 : 1250, language)}
          isRequired={field.isRequired}
          isShown={hasLeft}
          className={hasSteps ? undefined : "w-28"}
          steps={
            hasSteps
              ? { less: texts.form.less(field.label), more: texts.form.more(field.label) }
              : undefined
          }
          unit={unit}
        />
      </div>
      <Limits
        value={value}
        min={min}
        max={max}
        write={(limit) => numberText(limit, language)}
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
export function MoneyField({ currency, max = Number.MAX_SAFE_INTEGER, ...field }: MoneyFieldProps) {
  const { language } = useUi();
  const { hasLeft, onBlur } = useHasLeft();
  const decimals = decimalsOf(currency);
  // An agent that gives 500 compares it with this, and "500.00" would be another text.
  const digitsOf = (units: number) => shortest(decimalText(units, decimals));
  const unitsOf = (digits: string | null) => unitsIn(digits ?? "0", decimals) ?? 0;
  // Without signs between thousands, which somebody would have to move with each new digit.
  const write = moneyFormat(currency, language, {
    useGrouping: false,
    trailingZeroDisplay: "auto",
  });
  const format: NumberFormat = {
    key: `${language} ${currency}`,
    read: (text) => {
      const read = readAmount(text, { source: "localized", locale: language, currency });
      return read.state === "valid" ? { value: digitsOf(read.units) } : problemOf(read);
    },
    write: (digits) => write(unitsOf(digits)),
    take: (given) => {
      const read = readAmount(String(given), { source: "canonical", currency });
      return read.state === "valid" ? digitsOf(read.units) : undefined;
    },
    step: (digits, direction, isLarge) => {
      const by = math.moneyOf(direction * (isLarge ? wholeOf(currency) : 1), currency);
      const next = math.moneyOf(unitsOf(digits), currency).plus(by).fitting ?? max;
      return digitsOf(Math.min(max, Math.max(0, next)));
    },
    isAtBound: (digits, direction) =>
      digits !== null && (direction > 0 ? unitsOf(digits) >= max : unitsOf(digits) <= 0),
  };
  return (
    <Field {...frameOf(field)}>
      <div onBlur={onBlur}>
        <NumberInput
          value={field.value === null ? null : digitsOf(field.value)}
          onChange={(digits) => field.onChange(digits === null ? null : unitsOf(digits))}
          format={format}
          decimals={decimals}
          allowsNegative={false}
          example={write(1250 * wholeOf(currency))}
          isRequired={field.isRequired}
          isShown={hasLeft}
          className="w-44"
        />
      </div>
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
