import { wireMoney, type Json } from "@repo/definition";
import clsx from "clsx";
import { useState } from "react";

import { goDownTheColumn } from "../../components/down-the-column.ts";
import { controlClass } from "../../components/field.tsx";
import { readMoney } from "../../fields/values.ts";
import { useAmounts } from "../../money/amounts.ts";

interface PriceInputProps {
  label: string;
  column: string;
  currency: string;
  value: Json | undefined;
  invalid?: boolean;
  onChange: (value: Json) => void;
}

/** An amount in a table, where the head of the column is its label. */
export function PriceInput({
  label,
  column,
  currency,
  value,
  invalid = false,
  onChange,
}: PriceInputProps) {
  const { read, write } = useAmounts(currency);
  const [typed, setTyped] = useState<string>();
  const [isTyping, setIsTyping] = useState(false);
  const money = readMoney(value);
  const minor = typed === undefined ? undefined : read(typed)?.$money[0];
  // What somebody typed stays until the value is another one, such as from the row for all.
  const isOwn = typed !== undefined && minor === money?.[0];
  const isUnread = isOwn && minor === undefined && typed.trim() !== "";
  return (
    <span className="relative block">
      <input
        aria-label={label}
        aria-invalid={invalid || (isUnread && !isTyping)}
        data-column={column}
        inputMode="decimal"
        enterKeyHint="next"
        autoComplete="off"
        value={isOwn ? typed : money ? write(wireMoney(...money)) : ""}
        onFocus={({ target }) => target.select()}
        onBlur={() => {
          setIsTyping(false);
          if (minor !== undefined) setTyped(undefined);
        }}
        onKeyDown={goDownTheColumn}
        onChange={({ target }) => {
          setTyped(target.value);
          setIsTyping(true);
          onChange(read(target.value) ?? null);
        }}
        className={clsx(controlClass, "pr-12 text-right")}
      />
      <span
        aria-hidden
        className="text-muted pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm"
      >
        {currency}
      </span>
    </span>
  );
}
