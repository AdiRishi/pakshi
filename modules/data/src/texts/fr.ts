import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "account.has":
    "Il reste quelque chose dans « {collection} » : la suppression n'est pas encore possible.",
  "account.needed":
    "« {collection} » a encore besoin de quelque chose ici : la suppression n'est pas encore possible.",
  atLeastOne: "« {field} » doit être 1 ou plus.",
  choiceGone: "« {field} » n'est plus là, ou n'est pas publié. Choisissez à nouveau.",
  duplicate: "Il y en a déjà un avec le même « {fields} », ou quelqu'un est en train de le payer.",
  mustBeAfter: "« {later} » doit venir après « {earlier} ».",
  stillNeeded: "{collection} en a encore besoin. Supprimez-le d'abord là-bas.",
  peopleNeed:
    "Certaines personnes ont encore ceci comme « {field} ». Changez-le d'abord sur leurs pages.",
  "range.below": "« {field} » ne peut pas passer sous {limit}.",
  "range.above": "« {field} » ne peut pas dépasser {limit}.",
  "full.any": "Il n'y a pas assez de place dans {collection}.",
  "full.anyThen": "Il n'y a pas assez de place dans {collection} pour ce créneau.",
  "full.choice": "Il n'y a pas assez de place dans {collection} pour ce choix de « {field} ».",
  "full.choiceThen":
    "Il n'y a pas assez de place dans {collection} pour ce choix de « {field} » pour ce créneau.",
  "full.rule": "Il n'y a pas assez de place dans {collection} pour « {rule} ».",
  "full.ruleThen": "Il n'y a pas assez de place dans {collection} pour « {rule} » pour ce créneau.",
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
  "form.notNow": "L'envoi n'a pas pu se faire à l'instant. Réessayez dans un moment.",
  "form.preview": "Ceci est un aperçu, rien n'a été envoyé.",
  "form.gone": "Ce formulaire n'existe plus.",
  "form.changed":
    "Les questions ont changé. Rien n'a été envoyé. Rechargez le formulaire et vérifiez vos réponses.",
  "form.another": "Choisissez autre chose.",
  "refused.invalid": "Ce n'est pas possible ainsi.",
  "refused.duplicate": "Cela existe déjà.",
  "refused.condition": "Quelque chose a changé entre-temps. Regardez à nouveau, puis réessayez.",
  "refused.range": "C'est plus ou moins que ce qui est possible.",
  "refused.full": "Il n'y a plus de place.",
  "refused.notFound": "Cela n'existe plus.",
  "refused.inUse": "Autre chose en a encore besoin, donc cela reste.",
  "refused.tooMany": "Cela a été fait trop souvent. Réessayez plus tard.",
  "refused.signIn": "Connectez-vous d'abord.",
  "refused.checkAgain": "Vous êtes maintenant connecté. Vérifiez encore une fois, puis envoyez.",
  "refused.tooLate": "Cela a attendu trop longtemps. Veuillez le remplir à nouveau.",
  "refused.cannotPay": "Personne ne peut payer ici pour le moment.",
  "refused.failed":
    "Cela n'a pas marché. Réessayez. Si cela échoue encore, donnez-nous ce numéro : {id}.",
});
