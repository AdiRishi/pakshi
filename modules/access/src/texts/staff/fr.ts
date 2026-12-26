import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  accountChanged: "Quelqu'un a modifié cette personne entre-temps. Regardez avant de continuer.",
  accountGone: "Ce compte n'existe plus.",
  cantSee:
    "Votre rôle ne montre pas « {label} », donc vous ne pouvez pas y donner accès. Demandez à quelqu'un qui peut le voir.",
  dayPassed: "Choisissez un jour à venir.",
  hasEverything:
    "Cette personne a reçu l'accès à toute cette partie du site. Retirez celui-là, et ceci part avec.",
  neverGiven: "Cet accès n'a pas été donné, ou il était déjà terminé.",
  paidFor: "Cette personne a payé pour ceci, donc l'accès reste ouvert.",
  "did.access.end": "A mis fin à un accès de {thing}",
  "did.access.give": "A donné un accès à {thing}",
  "did.access.share": "A donné accès à tous les membres de {thing}",
  "did.access.unshare": "A mis fin à l'accès de tous les membres de {thing}",
  "log.everything": "Tout dans {label}",
});
