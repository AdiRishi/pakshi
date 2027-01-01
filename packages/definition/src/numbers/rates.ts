import { decimalText, unitsIn } from "./decimal.ts";

/** Taxes are kept in millionths, so that a percent can have four decimals. */
export const million = 1_000_000;
const places = 4;

/** 20 percent are 200,000 millionths. `undefined` with more decimals than are kept. */
export const ppmIn = (percent: number) => unitsIn(percent, places);

export const percentOf = (ppm: number) => Number(decimalText(ppm, places));
