import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  backupMissing: "Certains fichiers du site sont introuvables.",
  backupFiles:
    "La sauvegarde de la nuit les indique. Demandez à la personne qui déploie le site de les récupérer dans une copie locale.",
  backupStart: "Pakshi n'a pas pu lancer la sauvegarde de cette nuit.",
  backupLate: "Le site n’a pas eu de sauvegarde complète depuis deux jours.",
  backupAdvice:
    "Demandez à la personne qui déploie le site de vérifier le workflow de sauvegarde et de faire une copie maintenant avec pakshi backup.",
  noRefund:
    "Ce bouton ne peut pas rembourser. Quelqu'un qui peut rembourser peut le faire sous « Paiements ».",
});
