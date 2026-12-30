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
  isSent:
    "Quelqu'un vient de remplir un formulaire sur cet ordinateur. Si vous vous connectez, il sera envoyé en votre nom.",
  waitsForLook:
    "Quelqu'un vient de remplir un formulaire sur cet ordinateur. Connectez-vous pour le relire et l'envoyer.",
  notMine: "Ce n'était pas moi. L'effacer.",
  email: "Adresse e-mail",
  emailWrong: "Écrivez une adresse e-mail, comme asha@example.com.",
  emailCode: "Recevoir un code",
  linkLead: "Ce lien vous connecte en tant que {email}.",
  or: "ou",
  google: "Continuer avec Google",
  googleFailed:
    "La connexion avec Google n'a pas fonctionné. Réessayez, ou recevez un code par e-mail.",
  passkeyFailed:
    "La connexion avec une clé d'accès n'a pas fonctionné. Réessayez, ou demandez un code par e-mail.",
  passkeyNotAdded: "La clé d'accès n'a pas pu être ajoutée. Réessayez.",
  passkeyAgainWhy:
    "Votre connexion date un peu. Pour être sûr que c'est vous, reconnectez-vous, puis vous pourrez ajouter une clé d'accès.",
  passkeyTooOften: "Vous avez essayé trop souvent d'ajouter une clé d'accès aujourd'hui.",
  passkeyTooMany: "Vous avez déjà 20 clés d'accès. Supprimez-en une dont vous n'avez plus besoin.",
  passkeyThere: "Ce téléphone ou cet ordinateur a déjà une clé d'accès pour votre compte.",
  tooMany: "Trop de codes ont été demandés. Cherchez le dernier e-mail envoyé.",
  over: "Le délai est passé, ou le code a déjà servi. Recommencez.",
  tooManyWrong: "Il y a eu trop de codes erronés.",
  wait: {
    one: "Attendez {count} minute et réessayez.",
    other: "Attendez {count} minutes et réessayez.",
  },
  waitHours: {
    one: "Attendez {count} heure et réessayez.",
    other: "Attendez {count} heures et réessayez.",
  },
  notInvited:
    "{email} ne permet pas de se connecter ici. Prenez l'adresse que nous vous connaissons, ou demandez-nous une invitation.",
  codeTitle: "Entrez votre code",
  codeLead: {
    one: "Nous avons envoyé un e-mail à {email}. Son code est valable {count} minute.",
    other: "Nous avons envoyé un e-mail à {email}. Son code est valable {count} minutes.",
  },
  onlyAccounts:
    "Tant de codes sont demandés en ce moment que nous n'en envoyons un que si cette adresse a déjà un compte ici. D'ici là, chaque compte en reçoit trois par jour au maximum.",
  onlyOldAccounts:
    "Tant de codes ont été demandés aujourd'hui que nous n'en envoyons un que si cette adresse a un compte ici depuis plus d'un jour. D'ici là, chaque compte en reçoit trois par jour au maximum.",
  onlyFromHere:
    "Trop de codes ont été demandés pour cette adresse aujourd'hui. Nous n'en envoyons un autre que si vous vous êtes déjà connecté avec ce navigateur ou sur ce réseau.",
  elseMinutes: {
    one: "Si aucun e-mail n'arrive, redemandez un code dans {count} minute.",
    other: "Si aucun e-mail n'arrive, redemandez un code dans {count} minutes.",
  },
  elseHours: {
    one: "Si aucun e-mail n'arrive, redemandez un code dans {count} heure.",
    other: "Si aucun e-mail n'arrive, redemandez un code dans {count} heures.",
  },
  code: "Code",
  codeHelp:
    "Les 8 chiffres de l'e-mail le plus récent. Ne les donnez à personne. Si vous ne le trouvez pas, regardez dans vos courriers indésirables.",
  codeWrong: "Ce code n'est pas le bon, ou il n'est plus valable.",
  another: "Envoyer un nouveau code",
  otherAddress: "Utiliser une autre adresse",
  detailsTitle: "Encore une étape",
  detailsLead: "Il nous faut ceci pour terminer le compte de {email}.",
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
  detailsChanged:
    "Vos coordonnées ont changé. Rouvrez votre compte pour les vérifier avant d'enregistrer.",
  emailWhy: "Vous vous connectez avec {email}, et nos e-mails y arrivent.",
  newAddressStart: "Changer d'adresse",
  newAddressTitle: "Votre nouvelle adresse e-mail",
  newAddressLead:
    "Nous y enverrons un code. Votre compte aura la nouvelle adresse dès que vous aurez saisi ce code.",
  newAddress: "Nouvelle adresse e-mail",
  newAddressYes: "Changer d'adresse",
  newAddressNo: "Garder mon adresse",
  newAddressTaken:
    "Quelqu'un d'autre a cette adresse ici. Prenez-en une autre, ou déconnectez-vous et connectez-vous avec elle.",
  newAddressClosed: "On ne peut pas se connecter ici avec cette adresse. Prenez-en une autre.",
  newAddressKnown:
    "Nous connaissons déjà quelqu'un d'autre avec cette adresse. Prenez-en une autre, ou écrivez-nous.",
  newAddressAgainWhy:
    "Votre connexion date un peu. Pour être sûr que c'est vous, reconnectez-vous, puis vous pourrez changer d'adresse.",
  signingOut: "Déconnexion",
  everywhereWhy:
    "Si vous avez ouvert votre compte sur un téléphone ou un ordinateur que vous n'avez plus, déconnectez-vous partout.",
  everywhere: "Se déconnecter partout",
  deleting: "Supprimer votre compte",
  deletingWhy:
    "Supprimer votre compte efface définitivement votre profil. Certains dossiers liés au compte peuvent aussi être supprimés définitivement. D'autres peuvent être conservés.",
  delete: "Supprimer le compte",
  deleteTitle: "Supprimer votre compte ?",
  deleteWhy:
    "Une fois le compte associé à {email} supprimé, vous ne pourrez plus le récupérer. Les dossiers liés au compte peuvent aussi être supprimés définitivement. L'effacement de vos données personnelles peut prendre du temps.",
  deleteOrders: "Une commande en cours peut empêcher la suppression du compte.",
  deletePaid:
    "Vos éventuels abonnements prendront fin. Nous pouvons conserver l'historique des transactions sans votre nom ni vos coordonnées.",
  deleteInvoices: "Votre nom et votre adresse peuvent encore figurer sur les factures déjà émises.",
  deleteYes: "Supprimer pour toujours",
  deleteNo: "Garder mon compte",
  deleteAgain: "Reconnectez-vous d'abord",
  deleteAgainWhy:
    "Reconnectez-vous pour confirmer votre identité. Vous pourrez ensuite vérifier les conséquences de la suppression de votre compte.",
  goOn: "Continuer",
  "mail.code": "{code} est votre code pour {site}",
  "mail.codeHeading": "Votre code",
  "mail.codeText": {
    one: "Saisissez-le sur la page qui le demande. Il est valable {count} minute. Si vous recevez un autre code, utilisez le plus récent.",
    other:
      "Saisissez-le sur la page qui le demande. Il est valable {count} minutes. Si vous recevez un autre code, utilisez le plus récent.",
  },
  "mail.codeCare":
    "Ne le donnez à personne. Personne de {site} ne vous le demandera.\n\nSi vous n'avez pas demandé de code, vous pouvez ignorer cet e-mail.",
  "mail.newAddress": "{code} confirme votre nouvelle adresse pour {site}",
  "mail.newAddressText": {
    one: "Avec ce code, votre compte chez {site} aura cette adresse. Saisissez-le sur la page qui le demande. Il est valable {count} minute. Si vous recevez un autre code, utilisez le plus récent.",
    other:
      "Avec ce code, votre compte chez {site} aura cette adresse. Saisissez-le sur la page qui le demande. Il est valable {count} minutes. Si vous recevez un autre code, utilisez le plus récent.",
  },
  "mail.newAddressCare":
    "Ne le donnez à personne. Si vous n'avez pas demandé à {site} d'utiliser cette adresse, ignorez cet e-mail.",
  "mail.passkey": "Votre compte chez {site} a une nouvelle clé d'accès",
  "mail.passkeyHeading": "Vous avez une nouvelle clé d'accès",
  "mail.passkeyText":
    "Vous pouvez maintenant vous connecter à {site} avec l'empreinte, le visage ou le code PIN du téléphone ou de l'ordinateur où vous l'avez ajoutée. Le code par e-mail fonctionne toujours.",
  "mail.passkeyCare":
    "Si ce n'était pas vous, connectez-vous, supprimez la clé d'accès dans votre compte et déconnectez-vous partout.",
  "mail.replaced": "Votre adresse e-mail chez {site} a changé",
  "mail.replacedHeading": "Votre adresse a changé",
  "mail.replacedText":
    "Nous écrivons désormais à une autre adresse, et celle-ci n'ouvre plus votre compte.",
  "mail.replacedCare": "Si ce n'était pas vous, prévenez {site} tout de suite.",
  "mail.replacedByStaff":
    "Quelqu'un chez {site} a donné une autre adresse à votre compte le {day}. Nous écrivons désormais à celle-là, et celle-ci n'ouvre plus votre compte.",
  "mail.replacedByStaffCare": "Si vous ne l'avez pas demandé, répondez tout de suite à cet e-mail.",
  "mail.given": "Votre compte chez {site} a maintenant cette adresse",
  "mail.givenHeading": "Votre compte a maintenant cette adresse",
  "mail.givenText": "{site} l'a changée pour vous. Connectez-vous désormais avec cette adresse.",
  "mail.strangerHeading": "Il n'y a pas de compte pour cette adresse",
  "mail.strangerText":
    "Quelqu'un, peut-être vous, a essayé de se connecter à {site} avec cette adresse. Tout le monde ne peut pas y avoir un compte. Prenez l'adresse que {site} vous connaît, par exemple celle qui a reçu une invitation, ou demandez-en une.",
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
