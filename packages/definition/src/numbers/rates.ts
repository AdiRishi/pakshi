import { decimalText, numberIn, unitsIn } from "./decimal.ts";
import { timesFactor } from "./money.ts";
import { mustFit } from "./rounding.ts";

/** Taxes are kept in millionths, so that a percent can have four decimals. */
export const million = 1_000_000;
const places = 4;

/** 20 percent are 200,000 millionths. `undefined` with more decimals than are kept. */
export const ppmIn = (percent: number) => unitsIn(percent, places);

/** The nearest rate that is kept, for a percent that nobody can correct any more. */
export const ppmOf = (percent: number) => mustFit(timesFactor(1, percent, "half-up", places));

export const percentOf = (ppm: number) => numberIn(decimalText(ppm, places)) ?? ppm / 10 ** places;
