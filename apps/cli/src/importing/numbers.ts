import type { AmountReading, DecimalReading, NumberSample } from "@repo/definition/numbers";

import type { Mistake } from "./read-folder.ts";

const exampleIn = (locale: string) => new Intl.NumberFormat(locale).format(1250.5);

/**
 * What is wrong with the format of a number, as the end of a sentence that starts with its column.
 * `undefined` if its format is right, and something else may be wrong with it.
 */
export function wrongFormat(read: AmountReading | DecimalReading, locale: string | undefined) {
  if (read.state === "ambiguous") return `can mean ${read.meanings.join(" or ")}.`;
  if (read.state !== "invalid" || read.why !== "format") return undefined;
  return locale === undefined
    ? "has another decimal sign than a number before it. Write all numbers in one format."
    : `isn't written as in ${locale}, such as ${exampleIn(locale)}.`;
}

/** Said once for a file, because one answer corrects all of its numbers. */
export const formatAdvice = (file: string): Mistake => ({
  file,
  text: `Say how this file writes its numbers, as in --number-locale en for ${exampleIn("en")}, --number-locale de for ${exampleIn("de")} or --number-locale fr for ${exampleIn("fr").replaceAll(/\s/gu, " ")}.`,
});

export const sayNumbers = (samples: readonly NumberSample[]) =>
  samples
    .map(({ line, column, written, read }) => `${column} "${written}" is ${read} (line ${line})`)
    .join("; ");
