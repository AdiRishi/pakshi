import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "added.job": "Quelque chose que le module {id} fait tout seul n'a pas marché",
  "added.silent": "Le module {id} n'a pas pu dire ce qui a besoin de vous",
  "added.silentWhy": "La raison est dans les journaux. Prévenez la personne qui a créé le site.",
  "did.jobs.dismiss": "A retiré de la liste : {thing}",
  "did.jobs.run_again": "A relancé : {thing}",
  "did.notes.delete": "A supprimé une note sur {thing}",
  "did.notes.write": "A écrit une note sur {thing}",
  "note.empty": "Écrivez d'abord quelque chose.",
  "note.gone": "Cette note n'existe plus.",
  "note.long": "Une note a au plus {most} lettres.",
  "note.nothing": "Ce que concerne cette note n'existe plus.",
  "note.notTheirs": "Seule la personne qui a écrit une note peut la supprimer, ou un propriétaire.",
  "job.locked":
    "Le site a reçu une autre clé avant que ce soit fait, et seule l'ancienne permet de l'ouvrir.",
  "job.cutOff": "Cela durait trop longtemps et a été arrêté à chaque fois.",
  "job.forgotten": "Quelque chose a échoué, au sujet d'une personne effacée",
  "job.goesOn": "Pakshi essaie encore.",
  "job.gone": "Ce n'est plus là. Quelqu'un d'autre l'a peut-être relancé.",
  "job.often": "C'est arrivé {count} fois, la première le {since}.",
  "job.over": "Pakshi a arrêté d'essayer.",
  "job.restoredWebhook": "Webhook « {name} », référence {reference}",
  "job.checkDelivery":
    "Le site a accepté ce message le {received} avant la sauvegarde. Vérifiez s’il a été traité. Choisissez « Réessayer » uniquement si le travail reste à faire, ou « Ignorer » s’il est déjà fait.",
  "job.handler": "« {name} » n'a pas marché",
  "job.goneHandler": "Le site n'a plus rien de ce nom, donc rien n'a été fait pour {event}.",
  "job.loop":
    "Cela se relançait sans fin, et Pakshi l'a arrêté. La personne qui a créé le site peut le réparer.",
  "job.siteAdvice": "Si cela reste ici, prévenez la personne qui a créé le site.",
  "job.unavailable":
    "Cette version du site n’a pas pu exécuter « {name} ». Demandez au développeur de rétablir le module correspondant avant de réessayer.",
  "job.unknown": "Quelque chose que Pakshi fait tout seul n'a pas marché",
  "job.unknownAdvice": "Si cela reste ici, prévenez la personne qui s'occupe du site.",
  "job.refused": "La personne qui a appuyé sur le bouton a reçu un refus : « {why} »",
  "problems.again":
    "Quelqu'un peut choisir « Réessayer » dans Studio une fois la cause réglée. Si vous ne la connaissez pas, envoyez cet e-mail à la personne qui a créé le site.",
  "problems.never":
    "Pakshi ne peut pas réessayer. Envoyez cet e-mail à la personne qui a créé le site, et choisissez « Ignorer » dans Studio une fois que c'est réglé.",
  "problems.email": "Quelque chose n'a pas marché",
  "problems.heading": "Votre aide est nécessaire",
  "problems.more": { one: "Et un autre.", other: "Et {count} autres." },
  "problems.open": "Ouvrir Studio",
  "problems.opening":
    "Quelque chose n'a pas marché sur {site}, et cela ne s'arrangera pas tout seul.",
  "problems.site": "Nom du site",
  "problems.subject": "{site} : quelque chose n'a pas marché",
  "problems.until":
    "Tant que personne n'agit, rien ne se passe. Vous recevez un e-mail sur le même problème une fois par jour au plus.",
  "problems.when":
    "Quand Pakshi a abandonné quelque chose, ou que quelqu'un doit agir. Une fois par jour au plus pour le même problème.",
  "did.receivers.set_address": "A changé l'adresse de {thing}",
  "did.receivers.resume": "A repris les envois à {thing}",
  "did.receivers.try": "A envoyé un essai à {thing}",
  "did.receivers.send_again": "A remis un message en attente pour {thing}",
  "did.receivers.dismiss": "A ignoré un échec d'envoi à {thing}",
  "receivers.changed":
    "Le message ou l'application a changé. Fermez cette fenêtre et vérifiez à nouveau l'envoi.",
  "receivers.address": "Écrivez une adresse qui commence par https://, sans mot de passe.",
  "receivers.name": "Écrivez le nom du service, comme dans https://api.example.com/hooks.",
  "receivers.own": "C'est une adresse de votre propre site. Écrivez celle de l'autre service.",
  "receivers.gone": "Le site n'envoie plus rien à ce service.",
  "receivers.missing": "{name} n'a pas encore d'adresse",
  "receivers.missingWhy":
    "Le site a quelque chose à dire à ce service. Tant qu'un propriétaire n'écrit pas son adresse, il ne reçoit rien.",
  "receivers.failed": "Problème d'envoi à {name}",
  "receivers.failedMany": {
    one: "Un envoi reste sans confirmation.",
    other: "{count} envois restent sans confirmation.",
  },
  "receivers.noAnswer": "Personne n'a répondu.",
  "receivers.lastAnswer": "La dernière réponse était {status}.",
  "receivers.next":
    "Vérifiez ce que l'application a reçu avant de renvoyer ou d'ignorer chaque message.",
  "receivers.off":
    "Il a dit qu'il ne voulait plus rien, donc Pakshi n'y envoie plus rien. Un propriétaire peut reprendre les envois ou changer l'adresse.",
  "log.byButton": "{what}, avec le bouton « {button} »",
  "log.goneAccount": "un compte supprimé ({id})",
  "log.gone": "quelque chose qui n'existe plus",
  "log.hidden": "A modifié quelque chose que votre rôle ne montre pas",
});
