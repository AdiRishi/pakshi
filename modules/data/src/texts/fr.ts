import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "account.has":
    "Ce compte ne peut pas être supprimé tant qu'il a quelque chose dans « {collection} ».",
  "account.needed":
    "Ce compte ne peut pas être supprimé tant que « {collection} » en a encore besoin.",
  atLeastOne: "« {field} » doit être 1 ou plus.",
  choiceGone: "« {field} » n'est plus là, ou n'est pas publié. Choisissez à nouveau.",
  duplicate: "Il y en a déjà un avec le même « {fields} », ou quelqu'un est en train de le payer.",
  mustBeAfter: "« {later} » doit venir après « {earlier} ».",
  stillNeeded: "{collection} en a encore besoin. Supprimez-le d'abord là-bas.",
  "range.below": "« {field} » ne peut pas passer sous {limit}.",
  "range.above": "« {field} » ne peut pas passer au-dessus de {limit}.",
  "full.any": "Il n'y a pas assez de place dans {collection}.",
  "full.anyThen": "Il n'y a pas assez de place dans {collection} à ce moment-là.",
  "full.choice": "Il n'y a pas assez de place dans {collection} pour ce choix de « {field} ».",
  "full.choiceThen":
    "Il n'y a pas assez de place dans {collection} pour ce choix de « {field} » à ce moment-là.",
  "full.rule": "Il n'y a pas assez de place dans {collection} pour « {rule} ».",
  "full.ruleThen": "Il n'y a pas assez de place dans {collection} pour « {rule} » à ce moment-là.",
  "preview.only": "Ceci n'est qu'un aperçu",
  "preview.onlyWhy":
    "Ce que vous avez essayé ne fonctionne pas ici. Dans un aperçu, rien n'est enregistré, envoyé ni payé.",
  back: "Retour",
  "preview.over": "Cet aperçu est terminé",
  "preview.overWhy":
    "Son lien fonctionne une fois, dans un seul navigateur. Rouvrez l'aperçu depuis Studio.",
  "form.title": "Rien n'a été envoyé",
  "form.check": "Corrigez ceci, puis renvoyez le formulaire.",
  "form.elsewhere": "Ce formulaire vient d'un autre site.",
  "form.trap": "Laissez vide la case cachée, puis renvoyez le formulaire.",
  "form.tooFast": "C'était très rapide. Renvoyez le formulaire.",
  "form.tooOften": "Trop d'envois depuis votre réseau. Réessayez plus tard.",
  "form.tooLarge": "Ces fichiers sont trop lourds. Choisissez-en de plus petits.",
  "form.unreadable": "Le formulaire n'a pas pu être lu. Revenez en arrière et renvoyez-le.",
  "form.preview": "Ceci est un aperçu, rien n'a été envoyé.",
  "form.gone": "Ce formulaire n'existe plus.",
  "form.another": "Choisissez autre chose.",
});
