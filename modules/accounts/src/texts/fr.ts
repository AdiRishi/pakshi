import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "file.replace": "Vous en avez ajouté un. Choisissez-en un autre pour le remplacer.",
  none: "Cette page n'existe pas",
  noneWhy: "Ce site n'a pas de comptes.",
  signIn: "Se connecter",
  signInLead: "Nous vous enverrons un code par e-mail.",
  signInLeadNew:
    "Nous vous enverrons un code par e-mail. Si c'est votre première visite, il crée aussi votre compte.",
  email: "Adresse e-mail",
  emailWrong: "Écrivez une adresse e-mail, comme asha@example.com.",
  emailCode: "Recevoir un code",
  linkLead: "Ce lien vous connecte en tant que {email}.",
  or: "ou",
  google: "Continuer avec Google",
  googleFailed:
    "La connexion avec Google n'a pas fonctionné. Réessayez, ou recevez un code par e-mail.",
  tooMany:
    "Trop de codes ont été demandés. Attendez 15 minutes et réessayez, ou cherchez le dernier e-mail envoyé.",
  over: "Le délai est passé, ou le code a déjà servi. Recommencez.",
  usedUp: "Il y a eu trop de codes erronés. Demandez-en un nouveau.",
  notInvited:
    "{email} n'a pas de compte ici. La connexion est réservée aux personnes invitées, avec l'adresse de l'invitation.",
  codeTitle: "Entrez votre code",
  codeLead: {
    one: "Nous avons envoyé un e-mail à {email}. Son code est valable {count} minute.",
    other: "Nous avons envoyé un e-mail à {email}. Son code est valable {count} minutes.",
  },
  code: "Code",
  codeHelp:
    "8 chiffres. Si vous ne trouvez pas l'e-mail, regardez dans vos courriers indésirables.",
  codeWrong: "Ce n'est pas le code du dernier e-mail envoyé.",
  another: "Envoyer un nouveau code",
  otherAddress: "Utiliser une autre adresse",
  detailsTitle: "Encore une étape",
  detailsLead: "Il nous faut ceci pour terminer votre compte.",
  finish: "Terminer",
  signOut: "Se déconnecter",
  signOutAsk: "Se déconnecter ?",
  signOutLead: "Il vous faudra un nouveau code pour revenir.",
  stay: "Annuler",
  account: "Votre compte",
  signedInAs: "Adresse du compte : {email}",
  details: "Coordonnées",
  name: "Nom",
  phone: "Numéro de téléphone",
  emailLanguage: "Langue de nos e-mails",
  save: "Enregistrer",
  saved: "Vos coordonnées sont enregistrées.",
  signingOut: "Déconnexion",
  everywhereWhy:
    "Si vous avez ouvert votre compte sur un téléphone ou un ordinateur que vous n'avez plus, déconnectez-vous partout.",
  everywhere: "Se déconnecter partout",
  deleting: "Supprimer votre compte",
  deletingWhy: "Cela efface vos coordonnées et tout ce qui appartient à votre compte.",
  delete: "Supprimer le compte",
  deleteTitle: "Supprimer votre compte ?",
  deleteWhy:
    "Cela supprime le compte de {email} et tout ce qui lui appartient, maintenant et pour toujours. Personne ne pourra le récupérer.",
  deletePaid: "Vos abonnements s'arrêtent aussi.",
  deleteYes: "Supprimer pour toujours",
  deleteNo: "Garder mon compte",
  deleteAgain: "Reconnectez-vous d'abord",
  deleteAgainWhy:
    "Votre connexion date un peu. Pour vérifier que c'est bien vous, connectez-vous encore une fois, puis vous pourrez supprimer votre compte.",
  goOn: "Continuer",
  "mail.code": "{code} est votre code pour {site}",
  "mail.codeHeading": "Votre code",
  "mail.codeText": {
    one: "Saisissez-le dans le navigateur où vous l'avez demandé. Il est valable {count} minute.",
    other:
      "Saisissez-le dans le navigateur où vous l'avez demandé. Il est valable {count} minutes.",
  },
  "mail.codeCare":
    "Ne le donnez à personne. Personne de {site} ne vous le demandera.\n\nSi vous n'avez pas demandé de code, vous pouvez ignorer cet e-mail.",
  "mail.strangerHeading": "Il n'y a pas de compte pour cette adresse",
  "mail.strangerText":
    "Quelqu'un, peut-être vous, a essayé de se connecter à {site} avec cette adresse. Seules les personnes invitées ont un compte. Si vous avez reçu une invitation, connectez-vous avec l'adresse qui l'a reçue.",
  "mail.strangerCare": "Si ce n'était pas vous, vous pouvez ignorer cet e-mail.",
  "mail.invitedHeading": "Bienvenue chez {site}",
  "mail.invitedText": "{from} vous a créé un compte. Connectez-vous quand vous voulez.",
  "mail.signIn": "Se connecter",
  "mail.invitedCare": "Si vous n'attendiez pas cet e-mail, vous pouvez l'ignorer.",
  "mail.stranger": "Connexion à {site}",
  "mail.invited": "Vous avez un compte chez {site}",
  "mail.byCode":
    "Utilisez cette adresse e-mail, {email}. Vous recevrez ensuite un code par e-mail : pas besoin de mot de passe.",
  "mail.byGoogle": "Utilisez votre compte Google avec cette adresse e-mail, {email}.",
});
