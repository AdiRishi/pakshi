import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "authenticator.there":
    "Une application d'authentification est déjà reliée. Dissociez-la d'abord.",
  "can.edit": "Modifier {label}",
  "can.orders.edit": "Modifier les commandes, et reprendre des articles",
  "can.orders.fulfil": "Préparer et envoyer les commandes",
  "can.orders.read": "Voir les commandes",
  "can.payments.read": "Voir les montants, les paiements et les rapports d'argent",
  "can.payments.record":
    "Arrêter des abonnements, et marquer des problèmes de paiement comme réglés",
  "can.payments.refund": "Rembourser. Demande chaque fois le code de leur téléphone.",
  "can.people.edit": "Modifier et supprimer des personnes, et leur donner accès",
  "can.people.read": "Voir les personnes",
  "can.prices.edit": "Modifier les prix et les codes de réduction",
  "can.products.edit": "Décrire les articles et ajouter des photos",
  "can.products.publish": "Mettre des articles en vente, et les retirer",
  "can.products.read": "Voir les articles",
  "can.publish": "Publier {label}",
  "can.read": "Voir {label}",
  "can.settings.edit": "Modifier les réglages",
  "can.stock.edit": "Compter le stock",
  "can.website.edit": "Écrire des brouillons",
  "can.website.publish": "Publier",
  "can.website.read": "Voir le site avec ses brouillons",
  "code.tooMany": "Il y a eu trop de codes faux. Attendez {minutes} minutes, puis réessayez.",
  "code.used": "Ce code a déjà servi. Attendez que l'application affiche le suivant.",
  "code.wrong": "Ce code n'est pas correct. Utilisez le dernier que l'application affiche.",
  "link.over": "Ce lien ne marche plus. Demandez-en un autre.",
  "mail.guessed": "Quelqu'un essaie de deviner vos codes pour {site}",
  "mail.guessedText":
    "Quelqu'un qui est connecté au Studio de {site} avec votre compte a entré dix codes faux. Les codes de votre compte ne marchent pas pendant {minutes} minutes.\n\nSi ce n'était pas vous, quelqu'un d'autre a votre session. Changez votre mot de passe dans Studio, dans vos réglages. Cela déconnecte tous les autres navigateurs. Prévenez ensuite un propriétaire du site.\n\nSi c'était vous, attendez {minutes} minutes, et vérifiez que l'horloge de votre téléphone est juste.",
  "mail.invited": "{name} vous invite chez {site}",
  "mail.invitedText":
    "{name} vous invite à travailler sur le site de {site}. Ouvrez ce lien pour choisir un mot de passe :\n\n{link}\n\nIl marche une seule fois, pendant sept jours. Si vous n'attendiez pas cet e-mail, vous pouvez l'ignorer.",
  "mail.owner": "Quelqu'un a créé un lien vers le Studio de {site}",
  "mail.ownerNew": "Avec ce lien, {email} devient propriétaire de {site} dans Studio.",
  "mail.ownerPassword": "Avec ce lien, {email} choisit un nouveau mot de passe pour Studio.",
  "mail.ownerText":
    "{what} Il a été créé avec `pakshi owner`, par quelqu'un qui peut mettre le site en ligne.\n\nSi vous ne vous y attendiez pas, demandez à la personne qui s'occupe de votre site, et regardez dans Studio, sous « Équipe », qui en fait partie.",
  "mail.password": "Choisissez un nouveau mot de passe pour {site}",
  "mail.passwordText":
    "Quelqu'un a demandé un nouveau mot de passe pour votre compte chez {site}. Si c'était vous, choisissez-en un ici dans l'heure :\n\n{link}\n\nSi ce n'était pas vous, vous pouvez ignorer cet e-mail. Votre mot de passe ne change pas.",
  "member.already": "Cette personne fait déjà partie de l'équipe.",
  "member.gone": "Cette personne ne fait plus partie de l'équipe.",
  "member.lastOwner":
    "Un site a besoin d'un propriétaire. Donnez d'abord ce rôle à quelqu'un d'autre.",
  "member.noAddress": "Ce n'est pas une adresse e-mail.",
  "name.empty": "Écrivez votre nom.",
  "name.long": "Utilisez 100 caractères au plus.",
  onlyStudio: "Seules les pages de Studio peuvent demander cela.",
  partGone: "Cette partie du site n'existe plus.",
  "password.long": "Utilisez {most} caractères au plus.",
  "password.noEmail":
    "Ce site n'envoie pas d'e-mails. Demandez à un propriétaire du site un lien pour choisir un nouveau mot de passe.",
  "password.notYours": "Ce n'est pas votre mot de passe.",
  "password.ownInSettings": "Changez votre propre mot de passe dans vos réglages.",
  "password.short": "Utilisez au moins {least} caractères.",
  "password.theyCanAsk":
    "Ce site envoie des e-mails. Votre collègue peut demander un nouveau mot de passe sur la page de connexion.",
  "password.tooMany": "Il y a eu trop de demandes. Attendez une heure, puis réessayez.",
  quoted: "« {name} »",
  "role.changed":
    "Le site a changé, et l'un de ces droits n'existe plus. Ouvrez le rôle à nouveau.",
  "role.empty": "Choisissez au moins une chose que ces personnes peuvent faire.",
  "role.gone": "Ce rôle n'existe plus.",
  "role.inUse": "Quelqu'un a ce rôle. Donnez-lui-en d'abord un autre.",
  "role.lost": "Le rôle {label} permet moins",
  "role.lostWhy":
    "Le site n'a plus ceci, donc le rôle ne l'a plus non plus : {rights}. Vérifiez le rôle et enregistrez-le.",
  "role.name": "Donnez au rôle un nom de 60 caractères au plus.",
  "role.onlyOwner": "Seul un propriétaire connecté à Studio peut faire cela.",
  "role.owner": "Personne ne peut changer ce que peut faire un propriétaire.",
  "roles.bookkeeper": "Comptabilité",
  "roles.bookkeeperHelp": "Consulte les paiements et les commandes, sans rien modifier.",
  "roles.editor": "Rédaction",
  "roles.editorHelp": "Écrit et publie. Ne voit aucun montant.",
  "roles.manager": "Responsable",
  "roles.managerHelp":
    "Gère le quotidien. Peut tout faire, sauf modifier l'équipe et les réglages.",
  "roles.owner": "Propriétaire",
  "roles.ownerHelp": "Peut tout faire, aussi pour l'équipe et les réglages.",
  "roles.packer": "Préparation des commandes",
  "roles.packerHelp": "Prépare et envoie les commandes, et compte le stock. Ne voit aucun montant.",
  "roles.writer": "Rédaction de brouillons",
  "roles.writerHelp": "Écrit des brouillons, que quelqu'un d'autre publie. Ne voit aucun montant.",
  "signIn.again": "Recommencez avec votre adresse e-mail et votre mot de passe.",
  "signIn.tooManyCodes":
    "Il y a eu trop de codes faux. Attendez 15 minutes, ou choisissez un nouveau mot de passe.",
  "signIn.wrong": "L'adresse e-mail ou le mot de passe n'est pas correct.",
  signInFirst: "Votre session a pris fin. Connectez-vous et réessayez.",
  tooManyAttempts: "Il y a eu trop d'essais. Attendez {minutes} minutes, puis réessayez.",
});
