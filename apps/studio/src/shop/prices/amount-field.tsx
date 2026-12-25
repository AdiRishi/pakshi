import type { WireMoney } from "@repo/definition";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { TextField } from "../../components/field.tsx";
import { useAmounts } from "../../money/amounts.ts";

/** What somebody typed for an amount. */
export interface AmountTyped {
  readonly text: string;
  /** `null` if nothing is there, and undefined if it is no amount. */
  readonly amount: WireMoney | null | undefined;
}

/** An amount in the currency of the shop that somebody can still be typing. */
export function useAmountTyped(currency: string, first: WireMoney | null) {
  const { read, write } = useAmounts(currency);
  const [typed, setTyped] = useState<AmountTyped>(() => ({
    text: first ? write(first) : "",
    amount: first,
  }));
  return [
    typed,
    (text: string) => {
      const amount = text.trim() === "" ? null : read(text);
      setTyped({ text, amount: amount && amount.$money[0] < 0 ? undefined : amount });
    },
  ] as const;
}

interface AmountFieldProps {
  label: string;
  help?: string;
  currency: string;
  typed: AmountTyped;
  onType: (text: string) => void;
  isOptional?: boolean;
  /** Whether somebody has tried to save. */
  tried: boolean;
}

export function AmountField({
  label,
  help,
  currency,
  typed: { text, amount },
  onType,
  isOptional = false,
  tried,
}: AmountFieldProps): ReactNode {
  const { t } = useTranslation();
  return (
    <TextField
      label={label}
      help={help}
      tag={isOptional ? `${currency}, ${t("fields.optional").toLowerCase()}` : currency}
      inputMode="decimal"
      autoComplete="off"
      value={text}
      onChange={({ target }) => onType(target.value)}
      error={
        !tried
          ? undefined
          : amount === undefined
            ? t("fields.notDecimal")
            : amount === null && !isOptional
              ? t("fields.required")
              : undefined
      }
    />
  );
}
