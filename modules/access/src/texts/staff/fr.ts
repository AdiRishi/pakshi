import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  accountGone: "Ce compte n'existe plus.",
  dayPassed: "Choisissez un jour à venir.",
  "did.access.end": "A mis fin à un accès de {thing}",
  "did.access.give": "A donné un accès à {thing}",
  "log.everything": "Tout dans {label}",
});
