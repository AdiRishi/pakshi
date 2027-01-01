import * as BigDecimal from "effect/BigDecimal";

import { calculatorOn } from "./calculator.ts";
import type { Exact as ExactOn } from "./exact.ts";

/*
 * Math with amounts and rates in the Runtime. Code that a browser or a site loads takes
 * `numbers/site`, because Effect would make each page larger.
 */

const modes = { "half-up": "half-ceil", up: "ceil", down: "floor" } as const;

export const {
  exact,
  moneyOf,
  fromWire,
  readMoney,
  sumOfMoney,
  sumOf,
  partOf,
  proportion,
  shares,
  ppmOf,
} = calculatorOn<BigDecimal.BigDecimal>({
  read: BigDecimal.fromStringUnsafe,
  add: BigDecimal.sum,
  subtract: BigDecimal.subtract,
  multiply: BigDecimal.multiply,
  remainder: BigDecimal.remainderUnsafe,
  divideEvenly: BigDecimal.divideUnsafe,
  round: (value, rounding) => BigDecimal.round(value, { scale: 0, mode: modes[rounding] }),
  compare: BigDecimal.Order,
  toNumber: BigDecimal.toNumberUnsafe,
});

export type Exact = ExactOn<BigDecimal.BigDecimal>;
