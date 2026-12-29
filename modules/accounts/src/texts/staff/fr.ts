import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  accountGone: "Ce compte n'existe plus.",
  "person.inApp":
    "L'application gère la connexion et les coordonnées. Modifiez-les dans l'application.",
  "address.hadBySeveral":
    "Plusieurs personnes avaient l'adresse {email} auparavant. Écrivez celle que chacune a maintenant.",
  "address.proven":
    "Cette personne s'est déjà connectée. Pour lui donner une autre adresse, il faut un code, avec « Changer l'adresse ».",
  "address.taken": "Quelqu'un ici a déjà cette adresse.",
  "codes.many": "Des inconnus demandent peut-être des codes de connexion",
  "codes.manyWhy":
    "{count} codes ont été demandés et personne ne les a saisis. Jusqu'au {until}, seules les personnes qui ont un compte en reçoivent un. Les nouvelles personnes lisent quand redemander.",
  "codes.allWhy":
    "{count} codes ont été demandés en un jour. Jusqu'au {until}, seules les personnes dont le compte a plus d'un jour en reçoivent un. Les nouvelles personnes lisent quand redemander.",
  "did.accounts.sync": "A mis à jour un utilisateur de l’application",
  "did.accounts.delete_user": "A supprimé la fiche d’une personne",
  "did.accounts.add": "A ajouté {thing}",
  "did.accounts.block": "A bloqué {thing}",
  "did.accounts.unblock": "A laissé {thing} se connecter à nouveau",
  "did.accounts.change": "A modifié {thing}",
  "did.accounts.change_address": "A donné une autre adresse e-mail à {thing}",
  "did.accounts.new_address": "{thing} a changé sa propre adresse e-mail",
  "did.accounts.create": "A ajouté {thing}",
  "did.accounts.copy": "A téléchargé les données personnelles de {thing}",
  "did.accounts.delete": "A supprimé la fiche d'une personne",
  "did.accounts.invite": "A invité {thing} à se connecter",
  "did.accounts.link":
    "Quelqu'un qui peut déployer le site a créé un lien pour se connecter comme {thing}",
  "did.accounts.update": "A modifié {thing}",
  "field.locked":
    "Votre rôle ne permet pas de changer « {label} ». Un propriétaire du site le peut.",
  "find.people": "Personnes",
  "link.newcomer": "une nouvelle personne",
  "log.isBlocked": "Accès bloqué",
  "log.email": "E-mail",
  "log.language": "Langue",
  "log.group": "Groupe",
  "log.name": "Nom",
  "log.phone": "Téléphone",
  "log.secretEmail": "Un e-mail secret",
  "log.to": "À",
  "log.toStaff": "Membres de l'équipe ayant la permission « {permission} »",
  "person.blocked": "Cette personne est bloquée. Laissez-la d'abord se connecter à nouveau.",
  "person.changed": "Cette fiche a changé entre-temps. Ouvrez-la à nouveau pour voir.",
  "person.gone": "Cette fiche n'existe plus.",
  "person.nameless": "Indiquez au moins un nom, une adresse e-mail ou un numéro de téléphone.",
  "person.noAccount": "Cette personne n'a pas encore de compte.",
  "person.noAmounts":
    "Votre rôle ne montre pas les montants, donc vous ne pouvez pas chercher avec l'un d'eux.",
  "person.joinsMore":
    "Qui en fait partie peut ouvrir {things}, que votre rôle ne montre pas. Demandez à quelqu'un qui peut le voir.",
  "person.opensMore":
    "Cette personne a quelque chose dans {things} que votre rôle ne montre pas. Demandez à quelqu'un qui peut le voir.",
  "person.noSet": "Votre rôle ne montre pas ce dont dépend cette liste.",
  "person.noEmail":
    "Ajoutez d'abord une adresse e-mail. Personne ne peut se connecter sans adresse.",
  "did.groups.create": "A créé le groupe {thing}",
  "did.groups.rename": "A renommé le groupe {thing}",
  "did.groups.delete": "A supprimé le groupe {thing}",
  "did.groups.change": "A modifié les groupes de {thing}",
  "did.groups.join": "A mis {thing} dans le groupe « {note} »",
  "did.groups.leave": "A retiré {thing} du groupe « {note} »",
  "group.changed": "Ces groupes ont changé. Rouvrez le formulaire pour les vérifier.",
  "group.gone": "Ce groupe n'existe plus.",
  "group.nameless": "Donnez au groupe un nom de 60 lettres au plus.",
  "group.taken": "Un groupe porte déjà ce nom.",
  "email.code": "Code de connexion",
  "email.codeWhen": "Quand quelqu'un se connecte avec son adresse e-mail.",
  "email.newAddress": "Code pour une nouvelle adresse",
  "email.newAddressWhen": "Quand quelqu'un veut une autre adresse e-mail pour son compte.",
  "email.passkey": "Une nouvelle clé d'accès",
  "email.passkeyWhen": "Quand quelqu'un ajoute une clé d'accès à son compte.",
  "email.replaced": "L'adresse a changé",
  "email.replacedWhen": "Quand un compte a une autre adresse e-mail. Il part à l'ancienne.",
  "email.given": "La nouvelle adresse d'un compte",
  "email.givenWhen":
    "Quand l'équipe donne une autre adresse e-mail à quelqu'un. Il part à la nouvelle.",
  "email.replacedByStaff": "L'adresse a été changée par l'équipe",
  "email.replacedByStaffWhen":
    "Quand l'équipe donne une autre adresse e-mail à quelqu'un. Il part à l'ancienne.",
  "email.stranger": "Pas de compte pour cette adresse",
  "email.strangerWhen": "Quand quelqu'un sans compte essaie de se connecter.",
  "email.invited": "Invitation au site",
  "email.invitedWhen":
    "Quand quelqu'un de l'équipe, ou votre site, ajoute une personne et l'invite.",
  "value.site": "Nom du site",
  "value.code": "Code",
  "value.minutes": "Minutes",
  "value.day": "Jour",
  "value.from": "Qui a invité",
});
