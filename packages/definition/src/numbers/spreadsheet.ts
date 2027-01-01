import { decimalsOf } from "./currency.ts";
import { decimalText, plainNumber } from "./decimal.ts";
import { amountReader, decimalReader, type AmountReading, type DecimalReading } from "./parsing.ts";

/** Types and no interfaces, so that an answer of the command can have them as JSON. */
type Place = {
  readonly line: number;
  /** As its heading says. */
  readonly column: string;
};

/** A cell and what it was read as, so that somebody can check the format before anything is saved. */
export type NumberSample = Place & {
  readonly written: string;
  /** With a point and its currency, such as "1250.50 GBP". */
  readonly read: string;
};

/**
 * Reads all numbers of one spreadsheet, which has one format. That is of `locale`, or else the one that
 * the first clear number shows. Nothing is worked out from it for a number that could mean two things.
 */
export function spreadsheetNumbers(locale: string | undefined) {
  const source = { source: "spreadsheet", locale } as const;
  const readDecimal = decimalReader(source);
  const amountReaders = new Map<string, ReturnType<typeof amountReader>>();
  const samples = new Map<string, NumberSample>();
  let decimalMark: string | undefined;

  const inOneFormat = <Read extends AmountReading | DecimalReading>(read: Read) => {
    if (read.state !== "valid" || read.mark === undefined) return read;
    decimalMark ??= read.mark;
    return read.mark === decimalMark ? read : ({ state: "invalid", why: "format" } as const);
  };
  /** Keeps the first of each column, or the first that has more than digits. */
  const keep = (place: Place, written: string, read: string) => {
    const before = samples.get(place.column);
    if (!before || (/^\d+$/u.test(before.written) && !/^\d+$/u.test(written)))
      samples.set(place.column, { ...place, written, read });
  };

  return {
    decimal(written: string, decimals: number, place: Place) {
      const read = inOneFormat(readDecimal(written, decimals));
      if (read.state === "valid") keep(place, written, plainNumber(read.value));
      return read;
    },
    amount(written: string, currency: string, place: Place) {
      const reader = amountReaders.get(currency) ?? amountReader({ ...source, currency });
      amountReaders.set(currency, reader);
      const read = inOneFormat(reader(written));
      if (read.state === "valid")
        keep(place, written, `${decimalText(read.units, decimalsOf(currency))} ${currency}`);
      return read;
    },
    samples: (): readonly NumberSample[] => [...samples.values()],
  };
}
