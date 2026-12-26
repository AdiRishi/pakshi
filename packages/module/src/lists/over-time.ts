import * as Schema from "effect/Schema";

/**
 * The beginnings of days, weeks or months for a chart, in milliseconds since 1970, the earliest first.
 * Whoever asks knows the clock of the site.
 */
export const Steps = Schema.Array(Schema.Int).check(Schema.isMaxLength(400));

const quarter = 900_000;
/**
 * The quarter of an hour that a time is in, as SQL. Every clock of the world begins its day on one, so
 * the database can add up a year without knowing the days, and `inSteps` puts the sums where they belong.
 */
export const quarterOf = (time: string) => `${time} / ${quarter} * ${quarter}`;

/** Those that belong to each step. Whatever is before the first one is left out. */
export function inSteps<Row extends { readonly at: number }>(
  steps: readonly number[],
  rows: readonly Row[],
): readonly (readonly Row[])[] {
  const ofStep = Map.groupBy(rows, ({ at }) => steps.findLastIndex((begins) => begins <= at));
  return steps.map((_, index) => ofStep.get(index) ?? []);
}
