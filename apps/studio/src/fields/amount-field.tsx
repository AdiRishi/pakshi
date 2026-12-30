import { decimalsOf } from "@repo/definition/values";
import { wireMoney, type WireMoney } from "@repo/definition/wire";
import { MoneyField, SelectField, type FieldProps } from "@repo/ui";
import { useState } from "react";

import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

interface AmountFieldProps extends FieldProps<WireMoney | null> {
  currencies: readonly string[];
}

/** An amount in one of the currencies of its field. Staff choose which. */
export function AmountField({ value, onChange, currencies, ...field }: AmountFieldProps) {
  const { currency: label } = useWords(words);
  const [units = null, saved] = value?.$money ?? [];
  const [picked, setPicked] = useState(saved ?? currencies[0] ?? "");
  const currency = saved ?? picked;
  return (
    <div className="flex flex-wrap items-start gap-3">
      <div className="w-44">
        <MoneyField
          {...field}
          currency={currency}
          value={units}
          onChange={(amount) => onChange(amount === null ? null : wireMoney(amount, currency))}
        />
      </div>
      <SelectField
        label={label}
        choices={[...new Set([...currencies, currency])].map((one) => ({ value: one, label: one }))}
        value={currency}
        onChange={(next) => {
          if (next === null) return;
          setPicked(next);
          // 25.00 pounds become 25 yen and not 2,500, which has as many of the smallest units.
          const factor = 10 ** (decimalsOf(next) - decimalsOf(currency));
          if (units !== null) onChange(wireMoney(Math.round(units * factor), next));
        }}
      />
    </div>
  );
}
