import { readDecimal } from "@repo/definition/values";
import { useState, type ChangeEvent } from "react";

import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

interface Decimal {
  /** In the smallest unit, such as pence, as everything here. */
  value: number | undefined;
  decimals: number;
  write: (units: number) => string;
  /** Gets `null` for an empty text, and undefined for one that is no number. */
  onRead: (units: number | null | undefined) => void;
  /**
   * Whether somebody has tried to save, in a form with a button. What is wrong shows only then,
   * because a line that appears when they leave the input moves the button away under their click.
   */
  tried?: boolean | undefined;
}

/**
 * For an input with a number. It keeps what somebody types until they leave it, or until the value is
 * another one, such as from the row for all.
 */
export function useDecimal({ value, decimals, write, onRead, tried }: Decimal) {
  const text = useWords(words);
  const [typed, setTyped] = useState<string>();
  const [isTyping, setIsTyping] = useState(false);
  const read = (text: string) =>
    text.trim() === "" ? null : readDecimal(text.replaceAll(/\p{Sc}/gu, ""), decimals)?.units;
  const units = typed === undefined ? undefined : read(typed);
  const isOwn = typed !== undefined && (units ?? undefined) === value;
  const isWrong = isOwn && units === undefined && (tried ?? !isTyping);
  return {
    problem: isWrong ? (decimals ? text.notDecimal : text.notWhole) : undefined,
    input: {
      inputMode: decimals ? "decimal" : "numeric",
      autoComplete: "off",
      value: isOwn ? typed : value === undefined ? "" : write(value),
      onChange: ({ target }: ChangeEvent<HTMLInputElement>) => {
        setTyped(target.value);
        setIsTyping(true);
        onRead(read(target.value));
      },
      onBlur: () => {
        setIsTyping(false);
        if (units !== undefined) setTyped(undefined);
      },
    } as const,
  };
}
