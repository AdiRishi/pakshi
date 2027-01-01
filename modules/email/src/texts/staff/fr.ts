import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "did.email.change": "A changé les mots de l'e-mail « {thing} »",
  "did.email.send_to_myself": "S'est envoyé l'e-mail « {thing} »",
  "did.email.set_logo": "A changé {thing}",
  "did.email.save_draft": "A enregistré {thing}",
  "did.email.discard_draft": "A supprimé {thing}",
  "did.email.test_draft": "A demandé à recevoir un test de {thing}",
  "did.email.send_draft": "A approuvé {thing} pour envoi",
  "audience.changed":
    "L’aperçu ne correspond plus. Vérifiez à nouveau le brouillon et les destinataires.",
  "audience.empty": "Aucun destinataire de cette audience ne peut recevoir cet e-mail.",
  "log.draft": "le brouillon d'e-mail",
  "log.logo": "le logo des e-mails",
  "log.file": "Fichier",
  "did.email.send": "A envoyé l'e-mail « {thing} »",
  "did.email.send_named": "A envoyé l'e-mail « {thing} »",
  "job.dispatch":
    "La mise en file d’attente de l’e-mail approuvé a échoué pour certains destinataires",
  "job.tidy": "Le nettoyage de nuit des e-mails a échoué",
  "job.staff": "Problème d'envoi d'un e-mail d'équipe à {to}",
  "job.one": "Problème d'envoi de l'e-mail « {subject} » à {to}",
  "job.secret": "Problème d'envoi d'un code ou d'un lien personnel à {to}",
  "job.secretAdvice": "Cette personne peut en demander un autre.",
  "refused.account":
    "Cloudflare a suspendu tous les e-mails de ce compte. La personne qui s'occupe du site peut demander pourquoi à Cloudflare.",
  "refused.address": "Cloudflare n'a pas accepté cet e-mail. Vérifiez l'adresse {to}.",
  "refused.any": "Cloudflare n'a pas accepté cet e-mail.",
  "refused.enoughToday": "Le site a envoyé autant d'e-mails qu'il peut en envoyer en un jour.",
  hostUnavailable:
    "L'hôte n'a pas pu vérifier le quota de courriels. Si le problème persiste, demandez à l'administrateur de l'installation de vérifier le service de messagerie.",
  "refused.waits":
    "Le site a envoyé autant d'e-mails qu'il peut en envoyer en un jour. Ceux-ci partiront d'eux-mêmes dès qu'il pourra en envoyer d'autres.",
  "refused.plan":
    "L'abonnement Cloudflare du site n'envoie qu'à des adresses vérifiées. La personne qui s'occupe du site peut changer d'abonnement.",
  "refused.secret":
    "Le service de messagerie a refusé cet e-mail. Vérifiez l'adresse {to} avant de demander un nouveau code ou un nouveau lien.",
  "refused.settingUp": "Cloudflare configure encore l'envoi des e-mails de ce site.",
  "refused.stopped":
    "Cloudflare n'envoie plus rien à {to}, parce qu'un e-mail est revenu ou que quelqu'un s'est plaint. Vérifiez l'adresse.",
  "refused.theirServer": "Le serveur de {to} n'a pas accepté l'e-mail. Vérifiez l'adresse.",
  "refused.tooLarge": "L'e-mail est trop volumineux.",
  uncertain:
    "Le service de messagerie n'a pas confirmé la prise en charge. Vérifiez auprès du service avant un nouvel envoi.",
  stopped: "Le site a cessé d'envoyer des e-mails avant le départ de celui-ci.",
  tooLate:
    "Il n'a pas pu partir avant que son code ou son lien cesse de fonctionner. Cette personne peut en demander un autre.",
  "refused.sender":
    "Cloudflare n'autorise pas encore le site à envoyer des e-mails depuis {from}, donc personne ne les reçoit. La personne qui s'occupe du site doit configurer le domaine de cette adresse dans Cloudflare Email Service.",
  "refused.hostSender":
    "Cloudflare n'autorise pas encore Pakshi Cloud à envoyer des e-mails depuis {from}, donc personne ne reçoit ceux de ce site. Il n'y a rien à changer sur le site. Demandez à l'administrateur de l'installation de configurer le domaine de cette adresse dans Cloudflare Email Service.",
  "draft.missing": "Ce brouillon d'e-mail n'existe plus.",
  "draft.changed":
    "Quelqu'un a modifié ou supprimé ce brouillon. Rouvrez-le ou enregistrez un nouveau brouillon.",
  "draft.language": "Choisissez une langue du site.",
  "draft.paragraph": "Écrivez du texte dans ce paragraphe ou supprimez-le.",
  "draft.picture":
    "Choisissez une image PNG, JPEG ou GIF de 1 Mo au plus dans les médias ou retirez l'image.",
  "draft.alt": "Décrivez l'image pour les personnes qui ne peuvent pas la voir.",
  "change.sample": "Exemple",
  "change.latest": "Dernière commande si disponible",
  "change.onlySample": "Choisissez un exemple sans données client pour un envoi test.",
  "change.none": "Pakshi n'a pas cet e-mail, ou le site n'existe pas dans cette langue.",
  "change.nobody": "Seule une personne qui travaille dans Studio peut le recevoir.",
  "change.tooMany":
    "Vous vous êtes envoyé beaucoup d'e-mails pendant la dernière heure. Réessayez plus tard.",
  "change.taken":
    "Quelqu'un d'autre a modifié ceci entre-temps. Regardez les deux, puis enregistrez de nouveau.",
  "change.fixed": "Ceci ne peut pas être modifié dans cet e-mail.",
  "change.unknown": "Cet e-mail n'a pas {name}. Choisissez l'une de ses valeurs.",
  "change.tooLong": "C'est trop long. Il peut y avoir {most} caractères.",
  "place.subject": "Objet",
  "place.heading": "Titre",
  "place.opening": "Premières phrases",
  "place.note": "Votre propre note",
  "place.button": "Bouton",
  "logo.wrong":
    "Choisissez un PNG, un JPEG ou un GIF de 1 Mo au plus. Beaucoup de messageries n'affichent pas les autres images.",
  "job.many": { one: "{count} e-mail à vérifier", other: "{count} e-mails à vérifier" },
});
