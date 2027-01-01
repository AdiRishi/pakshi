import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "access.changed": "Les accès de l'équipe ont changé. Actualisez la page et réessayez.",
  "did.staff.replace": "A envoyé une invitation de remplacement à {thing}",
  "did.sign_in.accept_invitation": "{thing} a accepté une invitation de remplacement",
  "log.previous": "Identifiant du membre précédent",
  "log.invitation": "Identifiant de l'invitation",
  "member.reviewInvitation": "Vérifiez ou annulez d'abord l'invitation en attente.",
  "member.replaceSelf": "Seul un autre propriétaire peut remplacer votre compte.",
  "did.staff.approve_scope": "A approuvé les accès aux enregistrements pour {thing}",
  "review.release": "la version {release}",
  "review.approved": "Approuvé",
  "review.changed":
    "Cet examen est obsolète. Vérifiez à nouveau les accès dans le Studio en ligne.",
  "review.gone": "Cette version n'est plus disponible.",
  "review.unavailable":
    "Ce Runtime ne peut pas vérifier les restrictions d'accès de cette version.",
  "assignments.all": "Tous les enregistrements de {directory}",
  "assignments.newInvitation":
    "Les accès ont changé. Demandez à un propriétaire de vérifier vos droits et de vous envoyer une nouvelle invitation.",
  "assignments.changed": "Les accès de l'équipe ont changé. Vérifiez à nouveau les affectations.",
  "assignments.duplicate": "Choisissez un seul rôle par enregistrement.",
  "assignments.exclusive":
    "Choisissez tous les enregistrements ou sélectionnez-les individuellement.",
  "assignments.missing": "Un de ces enregistrements n'est plus disponible.",
  "assignments.inUse": "Retirez d'abord les affectations de l'équipe pour cet enregistrement.",
  "did.staff.save_assignments": "A modifié les affectations de {thing}",
  "action.changed":
    "Cette confirmation n’est plus valable. Ouvrez à nouveau l’action et vérifiez les détails.",
  "authenticator.there":
    "Une application d'authentification est déjà reliée. Dissociez-la d'abord.",
  "can.activity.read": "Voir qui a fait quoi",
  "can.website.analytics":
    "Explorer les événements et gérer les tableaux de bord partagés de tout le site",
  "can.edit": "Modifier {label}",
  "can.orders.edit": "Modifier les commandes, et reprendre des articles",
  "can.orders.fulfil": "Préparer et envoyer les commandes",
  "can.orders.read": "Voir les commandes",
  "can.payments.read": "Voir les montants, les paiements et les rapports d'argent",
  "can.payments.record":
    "Arrêter des abonnements, et marquer des problèmes de paiement comme réglés",
  "can.payments.refund": "Rembourser. Demande chaque fois le code de leur téléphone.",
  "can.people.export":
    "Télécharger toutes les données personnelles, y compris les commandes, les paiements et les réponses privées",
  "can.people.edit": "Modifier et supprimer des personnes, et leur donner accès",
  "can.people.read": "Voir les personnes",
  "can.prices.edit": "Modifier les prix et les codes de réduction",
  "can.products.edit": "Décrire les articles et ajouter des photos",
  "can.products.publish": "Mettre des articles en vente, et les retirer",
  "can.products.read": "Voir les articles",
  "can.publish": "Publier {label}",
  "can.approve": "Approuver {label}",
  "can.read": "Voir {label}",
  "can.settings.email_copies":
    "Lire les copies privées des e-mails, y compris les données personnelles et les montants. Nécessite aussi « Modifier les réglages ».",
  "can.settings.edit": "Modifier les réglages",
  "can.stock.edit": "Compter le stock",
  "can.website.edit": "Écrire des brouillons",
  "can.website.publish": "Publier",
  "can.website.read": "Voir le site avec ses brouillons",
  "code.tooMany": "Il y a eu trop de codes faux. Attendez {minutes} minutes, puis réessayez.",
  "code.used": "Ce code a déjà servi. Attendez que l'application affiche le suivant.",
  "code.wrong":
    "Ce code n'est pas correct. Utilisez le dernier que l'application affiche. Si cela n'aide pas, laissez votre téléphone régler l'heure lui-même.",
  "app.required":
    "Votre équipe utilise une application d'authentification. Reliez la vôtre pour continuer.",
  "did.staff.require_app":
    "A changé l'obligation pour l'équipe d'utiliser une application d'authentification",
  "did.staff.cancel_invitation": "A annulé l'invitation de {thing}",
  "did.staff.change_password": "A changé son mot de passe",
  "did.staff.change_role": "A donné un autre rôle à {thing}",
  "did.staff.confirm_authenticator": "A relié une application d'authentification",
  "did.staff.delete_role": "A supprimé le rôle {thing}",
  "did.staff.delete_view": "A supprimé la liste {thing}",
  "did.staff.disconnect_authenticator": "A déconnecté son application d'authentification",
  "did.staff.invite": "A invité {thing} dans l'équipe",
  "did.staff.succession": "A nommé {thing} propriétaire de Studio après vérification de la demande",
  "did.staff.request_recovery":
    "A demandé, avec une connexion d’administrateur Cloudflare, de nommer {thing} propriétaire de Studio. {note}",
  "did.staff.approve_recovery":
    "A invité {thing} à devenir propriétaire de Studio, avec une connexion d’administrateur Cloudflare. {note}",
  "did.staff.cancel_recovery":
    "A retiré, avec une connexion d’administrateur Cloudflare, la demande de nommer {thing} propriétaire de Studio. {note}",
  "did.staff.invite_first_owner": "A invité {thing} à devenir le premier propriétaire de Studio",
  "did.staff.make_password_link": "A créé un lien pour un nouveau mot de passe pour {thing}",
  "did.staff.remove": "A retiré {thing} de l'équipe",
  "did.staff.remove_from_outside": "L'hébergeur du site a retiré {thing} de l'équipe",
  "did.staff.renew_recovery_codes": "A créé de nouveaux codes de secours",
  "did.staff.save_role": "A modifié le rôle {thing}",
  "did.staff.save_settings": "A modifié ses propres réglages",
  "did.staff.save_view": "A enregistré la liste {thing}",
  isUpdating: "Pakshi est en cours de mise à jour. Réessayez dans une minute.",
  "find.team": "Équipe",
  "link.over": "Ce lien ne marche plus. Demandez-en un autre.",
  "log.getsEmails": "Reçoit les e-mails du site",
  "log.hasAuthenticator": "Application d'authentification",
  "log.name": "Nom",
  "log.role": "Rôle",
  "mail.guessed": "Quelqu'un essaie de deviner vos codes pour {site}",
  "mail.guessedHeading": "Quelqu'un essaie de deviner vos codes",
  "mail.guessedText":
    "Quelqu'un qui est connecté au Studio de {site} avec votre compte a entré dix codes faux. Les codes de votre compte ne marchent pas pendant {minutes} minutes.",
  "mail.guessedDo":
    "Si ce n'était pas vous, quelqu'un d'autre a votre session. Changez votre mot de passe dans Studio, dans vos réglages. Cela déconnecte tous les autres navigateurs. Prévenez ensuite un propriétaire du site.\n\nSi c'était vous, attendez {minutes} minutes, et vérifiez que l'horloge de votre téléphone est juste.",
  "mail.invitedText":
    "Vous pouvez travailler sur le site avec Studio. Choisissez un mot de passe pour commencer.",
  "mail.choose": "Choisir un mot de passe",
  "mail.invitedCare":
    "Cela marche une seule fois, pendant sept jours. Si vous n'attendiez pas cet e-mail, vous pouvez l'ignorer.",
  "mail.ownerText":
    "Choisissez un mot de passe pour accepter cette invitation. Vous pourrez gérer l’équipe, les réglages et toutes les données du site.",
  "mail.passwordHeading": "Choisissez un nouveau mot de passe",
  "mail.passwordText":
    "Quelqu'un a demandé un nouveau mot de passe pour votre compte chez {site}. Si c'était vous, choisissez-en un dans l'heure.",
  "mail.passwordCare":
    "Si ce n'était pas vous, vous pouvez ignorer cet e-mail. Votre mot de passe ne change pas.",
  "mail.passwordReset": "Votre mot de passe Studio pour {site} a été réinitialisé",
  "mail.passwordResetHeading": "Votre mot de passe Studio a été réinitialisé",
  "mail.passwordResetText":
    "Nous avons fermé toutes vos sessions précédentes. Si vous n'avez pas réinitialisé votre mot de passe, réinitialisez-le sans attendre depuis la page de connexion à Studio et prévenez un propriétaire du site.",
  "email.guessed": "Quelqu'un devine des codes",
  "email.guessedWhen": "Après dix codes faux de suite.",
  "email.invited": "Invitation à Studio",
  "email.invitedWhen": "Quand un propriétaire invite un collègue.",
  "email.owner": "Premier propriétaire de Studio",
  "email.ownerWhen": "Lors de l’invitation du premier propriétaire.",
  "email.password": "Nouveau mot de passe",
  "email.passwordWhen": "Quand un collègue demande un nouveau mot de passe.",
  "email.passwordReset": "Confirmation de réinitialisation du mot de passe",
  "email.passwordResetWhen": "Quand un collègue réinitialise son mot de passe.",
  "email.recovery": "Demande de changement de propriétaire de Studio",
  "email.recoveryWhen":
    "Quand un administrateur Cloudflare demande de remplacer un propriétaire qui ne peut plus agir.",
  "email.recovered": "Changement de propriétaire de Studio",
  "email.recoveredWhen": "Quand un administrateur Cloudflare a remplacé un propriétaire.",
  "email.successor": "Invitation à reprendre Studio",
  "email.successorWhen":
    "Quand un administrateur Cloudflare invite un nouveau propriétaire après le délai.",
  "value.successor": "Adresse e-mail du nouveau propriétaire",
  "value.site": "Nom du site",
  "value.minutes": "Minutes",
  "value.name": "Qui a invité",
  "mail.invited": "{name} vous invite chez {site}",
  "mail.owner": "Configurer Studio pour {site}",
  "mail.recovery": "Demande de changement de propriétaire de Studio pour {site}",
  "mail.recoveryHeading": "Une demande de changement de propriétaire de Studio",
  "mail.recoveryText":
    "Un administrateur du compte Cloudflare qui fait tourner {site} a demandé de nommer {email} propriétaire de Studio.",
  "mail.recoveryDo":
    "Rien ne change pendant au moins 24 heures. Si vous pouvez encore gérer Studio ou si vous ne reconnaissez pas cette demande, ouvrez Équipe dans Studio et faites opposition. Cela arrête le changement.\n\nSi vous ne pouvez pas vous connecter à Studio, contactez l’administrateur du compte Cloudflare.",
  "mail.recoveryOpen": "Ouvrir Équipe",
  "mail.recovered": "Changement de propriétaire de Studio pour {site}",
  "mail.recoveredHeading": "Studio a un nouveau propriétaire",
  "mail.recoveredText":
    "{email} est maintenant propriétaire de Studio pour {site}. Si vous ne vous y attendiez pas, contactez tout de suite l’administrateur du compte Cloudflare du site.",
  "mail.successor": "Devenir propriétaire de Studio pour {site}",
  "mail.successorText":
    "Comme propriétaire, vous pourrez gérer l’équipe, les réglages et toutes les données du site. Connectez-vous, ou créez votre compte avec une application d’authentification. L’administrateur qui vous a invité confirme ensuite le changement.",
  "mail.successorOpen": "Accepter la propriété",
  "mail.successorCare":
    "Cela marche une seule fois, pendant une heure. Si vous n'attendiez pas cet e-mail, vous pouvez l'ignorer.",
  "looking.changesNothing":
    "Vous voyez Studio comme {role}, et rien ne peut être modifié. Revenez d'abord au vôtre.",
  "looking.notAllowed": "Seul un propriétaire peut voir Studio comme quelqu'un d'autre.",
  "mail.password": "Choisissez un nouveau mot de passe pour {site}",
  "many.halfway": "Cela s'est arrêté à mi-chemin. Ouvrez-le pour voir où il en est.",
  "many.fewer": {
    one: "Cette liste en compte un de moins depuis que vous l'avez ouverte. Regardez-la avant de continuer. Rien n'a été fait.",
    other:
      "Cette liste en compte {count} de moins depuis que vous l'avez ouverte. Regardez-la avant de continuer. Rien n'a été fait.",
  },
  "many.more": {
    one: "Cette liste en compte un de plus depuis que vous l'avez ouverte. Regardez-le avant de continuer. Rien n'a été fait.",
    other:
      "Cette liste en compte {count} de plus depuis que vous l'avez ouverte. Regardez-les avant de continuer. Rien n'a été fait.",
  },
  "many.notThere": "Il n'est plus dans cette liste. Quelqu'un d'autre l'a modifié entre-temps.",
  "many.other":
    "Cette liste en contient d'autres depuis que vous l'avez ouverte. Regardez-la avant de continuer. Rien n'a été fait.",
  "many.over":
    "Studio ne peut pas continuer ceci. C'était il y a plus d'un jour, ou une autre personne est maintenant connectée.",
  "many.tooMany":
    "On peut en choisir au plus {most} à la fois. Utilisez un filtre pour en choisir moins. Rien n'a été fait.",
  "member.already": "Cette personne fait déjà partie de l'équipe.",
  "member.gone": "Cette personne ne fait plus partie de l'équipe.",
  "member.lastOwner":
    "Un site a besoin d'un propriétaire. Donnez d'abord ce rôle à quelqu'un d'autre.",
  "member.noAddress": "Ce n'est pas une adresse e-mail.",
  "name.empty": "Écrivez votre nom.",
  "name.long": "Utilisez 100 caractères au plus.",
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
  "role.invitationUnavailable":
    "Le rôle proposé n'est plus disponible. Demandez à un propriétaire de vous inviter à nouveau avec un autre rôle.",
  "role.lost": "Le rôle {label} permet moins",
  "role.lostWhy":
    "Le site n'a plus ceci, donc le rôle ne l'a plus non plus : {rights}. Vérifiez le rôle et enregistrez-le.",
  "role.name": "Donnez au rôle un nom de 60 caractères au plus.",
  "role.onlyOwner": "Seul un propriétaire connecté à Studio peut faire cela.",
  "role.owner": "Personne ne peut changer ce que peut faire un propriétaire.",
  "role.reassign": {
    one: "Un membre de l'équipe n'a plus aucune autorisation. Attribuez-lui un autre rôle.",
    other:
      "{count} membres de l'équipe n'ont plus aucune autorisation. Attribuez-leur un autre rôle.",
  },
  "role.reinvite": {
    one: "Une invitation ne fonctionne plus. Annulez-la et invitez à nouveau la personne avec un autre rôle.",
    other:
      "{count} invitations ne fonctionnent plus. Annulez-les et invitez à nouveau ces personnes avec un autre rôle.",
  },
  "role.unavailable": "Le rôle « {id} » est indisponible",
  "roles.bookkeeper": "Comptabilité",
  "roles.bookkeeperHelp":
    "Consulte les paiements et les commandes, et corrige une facture qui n'est pas juste.",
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
  "view.broken":
    "Cette liste demande quelque chose qui n'existe plus. Supprimez-la, et gardez-en une nouvelle.",
  "view.gone": "Cette liste gardée n'existe plus. Un collègue l'a probablement supprimée.",
  "view.long": "Cette liste a trop de filtres pour être gardée.",
  "view.name": "Donnez à la liste un nom de {most} caractères au plus.",
  "view.notTheirs": "Cette liste nomme quelque chose que votre rôle ne montre pas.",
  "view.taken": "Une liste gardée porte déjà ce nom. Choisissez-en un autre.",
});
