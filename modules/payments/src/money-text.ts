import { moneyText as write } from "@repo/definition/numbers";

import type { Amount } from "./provider/index.ts";

/** An amount as people read it, such as "£12.00". */
export const moneyText = ({ minorUnits, currency }: Amount, language: string) =>
  write(minorUnits, currency, language);

export const dateText = (time: number, language: string, timeZone: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone }).format(time);
