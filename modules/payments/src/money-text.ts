import { moneyText as write } from "@repo/definition/values";

import type { Amount } from "./provider/index.ts";

/** An amount as people read it, such as "£12.00". */
export const moneyText = ({ minor, currency }: Amount, language: string) =>
  write(minor, currency, language);

/** With the time, for two that can be from the same day. */
export const momentText = (time: number, language: string, timeZone: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: "long", timeStyle: "short", timeZone }).format(
    time,
  );

export const dateText = (time: number, language: string, timeZone: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone }).format(time);
