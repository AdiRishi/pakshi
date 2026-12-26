import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  tooMany: "Vous avez demandé trop d'e-mails. Réessayez plus tard.",
  notNow: "L'e-mail n'a pas pu partir à l'instant. Réessayez dans une minute.",
});
