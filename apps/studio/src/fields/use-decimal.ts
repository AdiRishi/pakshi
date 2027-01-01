import { useState, type ChangeEvent } from "react";

import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

/** In the smallest unit, such as pence. `null` if nothing is there, and undefined for what is no number. */
type Units = number | null | undefined;

interface Decimal {
  value: Units;
  /** What stands there while the value is undefined. Whoever keeps the value keeps this beside it. */
  unread: string | undefined;
  /** What the input is for, and how it reads. A text belongs to that alone. */
  identity: string;
  decimals: number;
  /** What the text says, or undefined if it is no number. */
  read: (text: string) => number | undefined;
  write: (units: number) => string;
  onRead: (units: Units, text: string) => void;
}

/**
 * For an input with a number. It keeps what somebody types until they leave it, or until the value is
 * another one, such as from the row for all.
 */
export function useDecimal({ value, unread, identity, decimals, read, write, onRead }: Decimal) {
  const text = useWords(words);
  const [typed, setTyped] = useState<{ readonly text: string; readonly identity: string }>();
  const unitsIn = (text: string) => (text.trim() === "" ? null : read(text));
  const isTyping = typed?.identity === identity && unitsIn(typed.text) === value;
  const kept = value === undefined ? (unread ?? "") : value === null ? "" : write(value);
  return {
    problem:
      value === undefined && !isTyping ? (decimals ? text.notDecimal : text.notWhole) : undefined,
    input: {
      inputMode: decimals ? "decimal" : "numeric",
      autoComplete: "off",
      value: isTyping ? typed.text : kept,
      onChange: ({ target }: ChangeEvent<HTMLInputElement>) => {
        setTyped({ text: target.value, identity });
        onRead(unitsIn(target.value), target.value);
      },
      onBlur: () => setTyped(undefined),
    } as const,
  };
}
