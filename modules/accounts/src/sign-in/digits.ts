import { plainDigits } from "@repo/definition/values";

export const codeDigits = 8;
/** How long a code works, unless there is a newer one before that. */
export const codeMinutes = 10;

/** Somebody may type it with the digits of their own script. */
export const readCode = (written: string) => plainDigits(written).replaceAll(/\D/gu, "");
/** In two groups, because that is easier to read and to type. */
export const showCode = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;
