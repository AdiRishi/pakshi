import { useState, type ChangeEvent } from "react";

import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

interface Decimal {
  /** In the smallest unit, such as pence, as everything here. */
  value: number | undefined;
  decimals: number;
  /** What the text says, or undefined if it is no number. */
  read: (text: string) => number | undefined;
  write: (units: number) => string;
  /** Gets `null` for an empty text, and undefined for one that is no number. */
  onRead: (units: number | null | undefined) => void;
}

/**
 * For an input with a number. It keeps what somebody types until they leave it, or until the value is
 * another one, such as from the row for all.
 */
export function useDecimal({ value, decimals, read, write, onRead }: Decimal) {
  const text = useWords(words);
  const [typed, setTyped] = useState<string>();
  const [isTyping, setIsTyping] = useState(false);
  const unitsIn = (text: string) => (text.trim() === "" ? null : read(text));
  const units = typed === undefined ? undefined : unitsIn(typed);
  const isOwn = typed !== undefined && (units ?? undefined) === value;
  const isWrong = isOwn && units === undefined && !isTyping;
  return {
    problem: isWrong ? (decimals ? text.notDecimal : text.notWhole) : undefined,
    input: {
      inputMode: decimals ? "decimal" : "numeric",
      autoComplete: "off",
      value: isOwn ? typed : value === undefined ? "" : write(value),
      onChange: ({ target }: ChangeEvent<HTMLInputElement>) => {
        setTyped(target.value);
        setIsTyping(true);
        onRead(unitsIn(target.value));
      },
      onBlur: () => {
        setIsTyping(false);
        if (units !== undefined) setTyped(undefined);
      },
    } as const,
  };
}
