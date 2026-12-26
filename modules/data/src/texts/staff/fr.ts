import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  accountGone: "Ce compte n'existe plus.",
  "address.inUse": "Cette page a cette adresse en ce moment. Donnez-lui-en d'abord une autre.",
  "address.taken":
    "Une autre page a l'adresse « {slug} », ou l'a eue avant. Choisissez-en une autre.",
  "address.takenBy":
    "« {title} » a l'adresse « {slug} », ou l'a eue avant. Choisissez-en une autre, ou libérez-la là-bas.",
  "address.takenByDeleted":
    "Quelque chose de supprimé avait l'adresse « {slug} ». Choisissez-en une autre.",
  "button.doesNotFit": "« {button} » ne convient plus ici.",
  "button.gone": "Ce bouton n'existe plus.",
  "button.publishFirst": "Il faut d'abord le publier dans cette langue.",
  collectionGone: "Cette partie du site n'existe plus.",
  "deleted.justNow": "Quelqu'un vient de le supprimer.",
  "deleted.over": "La suppression date de plus de 30 jours, ou c'est déjà rétabli.",
  "draft.changed": "Quelqu'un d'autre l'a modifié entre-temps. Regardez avant de continuer.",
  gone: "Ce n'est plus là.",
  "job.notify": "Personne n'a reçu d'e-mail pour ce qu'un visiteur a envoyé",
  "job.notifyAdvice": "Vous le trouvez avec les nouveaux.",
  "job.publish": "Quelque chose de prévu n'a pas été mis en ligne",
  "job.tidy": "Le nettoyage de la nuit n'a pas marché",
  "needed.first": "Le site en a besoin. À remplir, puis à publier.",
  onlySite: "Seul le site lui-même peut modifier cela.",
  "preview.noPage": "Ceci n'a pas de page à soi, il n'y a donc rien à montrer.",
  "publish.chooseLanguage": "Choisissez une langue.",
  "publish.tooMany": "C'est trop à la fois. Choisissez-en moins.",
  "publish.timePassed": "Ce moment est passé. Choisissez-en un autre, ou publiez maintenant.",
  "questions.changed":
    "Quelqu'un d'autre a modifié les questions entre-temps. Ouvrez-les à nouveau.",
  "record.changed": "Quelqu'un d'autre l'a modifié entre-temps. Ouvrez-le à nouveau pour voir.",
  "record.chooseOwner": "Choisissez à qui cela appartient.",
  "report.gone": "Ce rapport n'existe plus.",
  savedBefore: "C'est déjà enregistré.",
  "version.gone": "Cette version n'est plus là.",
  taken: "La place est prise par {titles}.",
  quoted: "« {title} »",
  "needed.more": "Le site en a aussi besoin en {languages}. À remplir, puis à publier.",
  "publish.stopped": "La mise en ligne n'a pas marché. {why}",
  "publish.languages": "En {languages}.",
  "repeat.stopped": "Rien n'a été ajouté, car le {day} n'est pas libre.",
  rowsAtMost:
    "Un fichier peut avoir {most} lignes. Réduisez la liste avec un filtre, par exemple par date.",
  "notify.title": "{form} : {name}",
  "notify.inStudio": "dans Studio",
  "notify.more": "Certaines réponses se trouvent seulement dans Studio.",
  "notify.open": "À ouvrir dans Studio :\n{page}",
  noAmounts: "Votre rôle ne montre pas les montants, donc une liste ne peut pas s'en servir.",
});
