import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  done: "C'est fait",
  goOn: "Continuer",
  optional: "facultatif",
  checkAgain: "Merci de vérifier ceci.",
  elsewhere: "Ce formulaire ne peut pas être utilisé ici",
  elsewhereWhy:
    "Il a été envoyé depuis un autre site, ou votre navigateur cache sa provenance. Ouvrez la page sur ce site et réessayez.",
  failed: "Cela n'a pas fonctionné",
  failedWhy: "L'erreur vient de nous. Réessayez dans quelques minutes.",
  soon: "Ce site revient dans un instant. Veuillez réessayer.",
  closed: "Les données de ce site sont en cours de restauration. Réessayez dans quelques minutes.",
});
