import { amountReader, decimalsOf } from "@repo/definition/values";
import { wireMoney, type WireMoney } from "@repo/definition/wire";
import clsx from "clsx";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { goDownTheColumn } from "../components/down-the-column.ts";
import { controlClass, Field, type FieldProps } from "../components/field.tsx";
import { useDecimal } from "../fields/use-decimal.ts";
import { useClock } from "../shell/site.ts";

/** `null` if nothing is there, and undefined if somebody typed what is no amount. */
export type Amount = WireMoney | null | undefined;

interface AmountInputProps extends FieldProps {
  currency: string;
  value: Amount;
  onChange: (amount: Amount) => void;
  readOnly?: boolean;
  /** Its name in a table, where the head is the label. Enter goes to the next one below. */
  column?: string;
}

/** An amount in one currency. */
export function AmountInput({
  currency,
  value,
  onChange,
  readOnly,
  column,
  ...field
}: AmountInputProps) {
  const { i18n } = useTranslation();
  const { locale } = useClock();
  const decimals = decimalsOf(currency);
  const plain = new Intl.NumberFormat(i18n.language, {
    minimumFractionDigits: decimals,
    useGrouping: false,
  });
  const { problem = field.error, input } = useDecimal({
    value: value?.$money[0],
    decimals,
    read: (text) => amountReader(currency, locale)(text),
    write: (units) => plain.format(units / 10 ** decimals),
    onRead: (units) => onChange(units == null ? units : wireMoney(units, currency)),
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
