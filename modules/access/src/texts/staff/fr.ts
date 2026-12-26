import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  accountGone: "Ce compte n'existe plus.",
  cantSee:
    "Votre rôle ne montre pas « {label} », donc vous ne pouvez pas y donner accès. Demandez à quelqu'un qui peut le voir.",
  dayPassed: "Choisissez un jour à venir.",
  "did.access.end": "A mis fin à un accès de {thing}",
  "did.access.give": "A donné un accès à {thing}",
  "log.everything": "Tout dans {label}",
});
