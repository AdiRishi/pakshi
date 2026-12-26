import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "added.job": "Quelque chose que le module {id} fait tout seul n'a pas marché",
  "added.silent": "Le module {id} n'a pas pu dire ce qui a besoin de vous",
  "added.silentWhy": "La raison est dans les journaux. Prévenez la personne qui a créé le site.",
  "did.jobs.dismiss": "A retiré de la liste : {thing}",
  "did.jobs.run_again": "A relancé : {thing}",
  "job.locked":
    "Le site a reçu une autre clé avant que ce soit fait, et seule l'ancienne permet de l'ouvrir.",
  "job.cutOff": "Cela durait trop longtemps et a été arrêté à chaque fois.",
  "job.forgotten": "Quelque chose a échoué, au sujet d'une personne effacée",
  "job.goesOn": "Pakshi essaie encore.",
  "job.gone": "Ce n'est plus là. Quelqu'un d'autre l'a peut-être relancé.",
  "job.over": "Pakshi a arrêté d'essayer.",
  "job.site": "Quelque chose que le site fait tout seul n'a pas marché",
  "job.handler": "« {name} » n'a pas marché",
  "job.goneHandler": "Le site n'a plus rien de ce nom, donc rien n'a été fait pour {event}.",
  "job.siteAdvice": "Si cela reste ici, prévenez la personne qui a créé le site.",
  "job.unknown": "Quelque chose que Pakshi fait tout seul n'a pas marché",
  "job.unknownAdvice": "Si cela reste ici, prévenez la personne qui s'occupe du site.",
  "job.refused": "La personne qui a appuyé sur le bouton a reçu un refus : « {why} »",
  "log.byButton": "{what}, avec le bouton « {button} »",
  "log.goneAccount": "un compte supprimé ({id})",
  "log.gone": "quelque chose qui n'existe plus",
  "log.hidden": "A modifié quelque chose que votre rôle ne montre pas",
});
