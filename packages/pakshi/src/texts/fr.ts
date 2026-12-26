import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  build: "Ceci est un aperçu. Ici, rien n'est enregistré, envoyé ni payé.",
  draft: "Ceci est un aperçu. Seul ce navigateur montre le brouillon.",
  unfinished: "Ce qui n'est pas terminé n'y est pas encore.",
  close: "Fermer l'aperçu",
});
