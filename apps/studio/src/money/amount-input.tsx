import { decimalsOf, editableAmount, readAmount } from "@repo/definition/numbers";
import { wireMoney, type WireMoney } from "@repo/definition/wire";
import clsx from "clsx";
import type { ComponentProps } from "react";

import { goDownTheColumn } from "../components/down-the-column.ts";
import { controlClass, Field, type FieldProps } from "../components/field.tsx";
import { useDecimal } from "../fields/use-decimal.ts";
import { useClock } from "../shell/site.ts";

/** `null` if nothing is there, and undefined if somebody typed what is no amount. */
export type Amount = WireMoney | null | undefined;

interface AmountInputProps extends FieldProps {
  currency: string;
  value: Amount;
  /** What stands there while the value is undefined, kept with the value. */
  unread?: string | undefined;
  /** What the price is of, such as a size in one market. */
  target: string;
  /** With the text, to keep it as `unread`. */
  onChange: (amount: Amount, text: string) => void;
  readOnly?: boolean;
  /** Its name in a table, where the head is the label. Enter goes to the next one below. */
  column?: string;
}

/** An amount in one currency. */
export function AmountInput({
  currency,
  value,
  unread,
  target,
  onChange,
  readOnly,
  column,
  ...field
}: AmountInputProps) {
  const { locale } = useClock();
  const decimals = decimalsOf(currency);
  const { problem = field.error, input } = useDecimal({
    // The same number of units is another price in another currency.
    value: value && (value.$money[1] === currency ? value.$money[0] : null),
    unread,
    identity: JSON.stringify([target, currency, locale]),
    decimals,
    read: (text) => {
      const read = readAmount(text, { source: "localized", locale, currency });
      return read.state === "valid" ? read.units : undefined;
    },
    write: (units) => editableAmount(units, currency, locale),
    onRead: (units, text) => onChange(units == null ? units : wireMoney(units, currency), text),
  });
  const control = ({ className, ...props }: ComponentProps<"input">) => (
    <span className="relative block max-w-44">
      <input
        {...input}
        {...props}
        data-column={column}
        readOnly={readOnly}
        onFocus={({ target }) => target.select()}
        className={clsx(controlClass, "pr-13", className)}
      />
      <span
        aria-hidden
        className="text-muted-foreground pointer-events-none absolute inset-y-0 right-3 z-1 flex items-center text-sm"
      >
        {currency}
      </span>
    </span>
  );
  if (column === undefined)
    return (
      <Field {...field} error={problem}>
        {control}
      </Field>
    );
  return control({
    "aria-label": field.label,
    "aria-invalid": problem !== undefined,
    enterKeyHint: "next",
    onKeyDown: goDownTheColumn,
    className: "text-right",
  });
}
