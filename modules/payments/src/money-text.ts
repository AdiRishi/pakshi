import { decimalsOf } from "@repo/definition";

import type { Amount } from "./provider/index.ts";

/** An amount as people read it, such as "£12.00". */
export const moneyText = ({ minor, currency }: Amount, language: string) =>
  new Intl.NumberFormat(language, { style: "currency", currency }).format(
    minor / 10 ** decimalsOf(currency),
  );

export const dateText = (time: number, language: string, timeZone: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone }).format(time);
