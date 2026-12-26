import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  accountGone: "Ce compte n'existe plus.",
  dayPassed: "Choisissez un jour à venir.",
});
