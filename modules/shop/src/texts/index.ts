import { visitorTexts } from "@repo/definition/texts";
import { startOfDay } from "@repo/definition/time";

import { ar } from "./ar.ts";
import { en } from "./en.ts";
import { fr } from "./fr.ts";
import { hi } from "./hi.ts";
import { mfe } from "./mfe.ts";

export const forVisitors = visitorTexts("shop", { en, fr, hi, mfe, ar });

export type SayToBuyers = ReturnType<typeof forVisitors.in>;

export const expectedOn = (day: string, say: SayToBuyers) =>
  say("expected", { day: { day: startOfDay(day, "UTC"), timeZone: "UTC" } });
