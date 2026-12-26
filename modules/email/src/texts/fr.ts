import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  notNow: "L'e-mail n'a pas pu partir à l'instant. Réessayez dans une minute.",
});
