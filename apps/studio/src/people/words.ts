import { de } from "../i18n/french.ts";
import { inLanguages } from "../i18n/words.ts";
import { words as ofLists } from "../lists/words.ts";

export const words = inLanguages({
  en: {
    ...ofLists.en,
    search: "Search by name, email or phone number",
    searchApp: "Name, user ID, email or phone",
    none: "Nobody is here yet",
    noneWhy: "Whoever signs up on your website shows up here. You can also add somebody yourself.",
    noneWhyApp: "People appear here when they use the app.",
    userId: "User ID",
    noneWhyInvited: "Only people whom you add here can sign in on your website.",
    noneWhyDomains: (domains: string) =>
      `Whoever has an address at ${domains} can sign in on your website, and whom you add here.`,
    noneWhyShop: "Whoever buys in your shop shows up here. You can also add somebody yourself.",
    orders: "Orders",
    lastOrder: "Last order",
    hasBought: "Has bought",
    email: "Email",
    phone: "Phone",
    language: "Language",
    account: "Account",
    hasOne: "Can sign in",
    hasNone: "No account",
    isBlocked: "Blocked",
    added: "Added",

    addedOn: (moment: string) => `Added ${moment}`,
    joined: (moment: string) => `Signed in for the first time ${moment}`,
    neverSignedIn: "Hasn't signed in yet",
    invitedOn: (moment: string) => `Invited ${moment}`,
    seeThem: (list: string) => `See them in ${list}`,
    withoutAccount: (names: string, others: number) =>
      `Without an account: ${names}${others ? ` and ${others} more` : ""}.`,
    canJoin: "Gets an account when they sign in with this address",
    blockedOn: (moment: string) => `Blocked ${moment}`,
    canInvite: "Has no account. Send an invitation to let them sign in.",
    cantSignIn: "Has no account, and can't sign in without an email address",
    details: "Details",
    emailFixed: "They have signed in already. “Change the address” is in the menu at the top.",
    address: "Change the address",
    addressTitle: (name: string) => `Another address for ${name}`,
    addressWhy:
      "Make sure that it's really them who asks. Whoever reads the new mailbox can sign in as them.",
    addressEnds: (email: string) =>
      `They're signed out everywhere, and ${email} gets an email about it.`,
    newAddress: "New email address",
    addressChanged: "The address is changed",
    notYours: "Your role can't change these",
    saved: "Saved",
    changedMeanwhile: "The saved value changed. Choose which value to keep, then save again.",
    previous: "The one before",
    next: "The next one",

    tellThem: "Invite them by email",
    tellThemHint: "They get a link to the page where they sign in.",
    addAndInvite: "Add and invite",
    sendsTo: (email: string) => `${email} gets an email with a link to sign in.`,
    invited: (email: string) => `The invitation is on its way to ${email}`,

    invite: "Send an invitation",
    inviteTitle: (name: string) => `Invite ${name}?`,
    inviteWhy: (email: string) =>
      `${email} gets a link to the page where they sign in on your website.`,
    inviteWhyNew: (email: string) =>
      `${email} gets an account, and a link to the page where they sign in on your website.`,
    inviteConfirm: "Send",
    inviteManyTitle: (count: string) => `Invite ${count}?`,
    inviteManyWhy:
      "Each of them gets a link to the page where they sign in, and an account if they have none. Nobody without an email address can be invited.",

    block: "Block",
    blockTitle: (name: string) => `Block ${name}?`,
    blockWhy:
      "They're signed out everywhere, and can't sign in again until you let them. What belongs to them stays, and a subscription goes on.",
    blockOthers: (names: string) =>
      `The same mailbox belongs to ${names} too, who can still sign in.`,
    sameMailbox: "In the same mailbox",
    sameMailboxWhy: "A block takes only one of them. Open the other to block that one too.",
    blocked: (name: string) => `${name} is blocked`,
    unblock: "Let them sign in again",
    unblockTitle: (name: string) => `Let ${name} sign in again?`,
    unblockWhy: "They find everything as it was.",
    unblocked: (name: string) => `${name} can sign in again`,

    copy: "Download personal data",
    fileUnavailable: "A file is unavailable. Try downloading the copy again.",
    delete: "Delete",
    deleteTitle: (name: string) => `Delete ${name}?`,
    deleteWhy:
      "They're signed out, and lose what they could open. What belongs to them is deleted too. Nobody can bring it back. To keep somebody out, block them.",
    deleteWhyNoAccount: "What belongs to them is deleted too. Nobody can bring it back.",
    deleteManyTitle: (count: string) => `Delete ${count}?`,
    deleteManyWhy:
      "Whoever is signed in is signed out. What belongs to each of them, and what they could open, goes with them. Nobody can bring it back.",
    membershipEnds: "A subscription ends at once, and no money goes back.",
    membershipsEnd: "Their subscriptions end at once, and no money goes back.",
    ordersStay:
      "Orders stay for your books, without the name, the address, the email and the phone.",
    paymentsStay:
      "Payments stay without the buyer’s details. Issued invoices and credit notes stay as written.",
    messagesStay:
      "This also deletes form answers sent from this account and guest answers with this person’s reply address.",
    deleteConfirm: (count: string) => `Delete ${count}`,
    deleted: (name: string) => `${name} is deleted`,

    access: "What they can open",
    through: (what: string) => `Because they belong to “${what}”`,
    accessNone: "Nobody has given them access, and they haven't paid for any.",
    because: {
      payment: "Paid for",
      subscription: "Part of a subscription",
      gift: "Given by you or the website",
    },
    forGood: "for good",
    until: (moment: string) => `until ${moment}`,
    untilDay: (day: string) => `until the end of ${day}`,
    unseen: "Something that your role doesn't show",
    everythingIn: (part: string) => `Everything in ${part}`,
    oneIn: (title: string, part: string) => `${title}, ${part}`,
    everythingHint: "Also what is added later.",
    give: "Give access…",
    giveTitle: (whom: string) => `Give access to ${whom}`,
    giveWhy: "They don't pay for it. They can open it on the website at once.",
    giveWhyNoAccount: "They don't pay for it. They can open it once they have an account.",
    giveManyWhy:
      "They don't pay for it. Whoever has an account can open it on the website at once, and the others once they have one.",
    giveConfirm: "Give access",
    part: "Part of the website",
    what: "What can they open?",
    whatEnds: "What can't they open any more?",
    one: "One of them",
    choose: "Choose one.",
    which: (part: string) => `Which one in ${part}?`,
    lastDay: "Last day",
    lastDayHint: "Leave this empty if it's for good.",
    given: (name: string) => `${name} can open it now`,
    givenNoAccount: (name: string) => `${name} can open it once they have an account`,
    end: "End access",
    endMany: "End access…",
    endTitle: "End this access?",
    endManyTitle: (count: string) => `End the access of ${count}`,
    endWhy: (what: string) =>
      `They can't open “${what}” any more, unless they paid for it as well.`,
    endAllWhy:
      "This ends everything that was given in the same part. What they paid for stays open.",
    endManyWhy: "Only what was given as a present ends. What they paid for stays open.",
    endAllManyWhy:
      "This ends everything that each of them was given in the same part, also single ones. What they paid for stays open.",
    ended: "The access has ended",
  },
  fr: {
    ...ofLists.fr,
    search: "Rechercher un nom, un e-mail ou un numéro de téléphone",
    searchApp: "Nom, identifiant, e-mail ou téléphone",
    none: "Il n'y a encore personne ici",
    noneWhy:
      "Les personnes qui s'inscrivent sur votre site s'affichent ici. Vous pouvez aussi en ajouter vous-même.",
    noneWhyApp: "Les personnes apparaissent ici quand elles utilisent l’application.",
    userId: "Identifiant de l’utilisateur",
    noneWhyInvited:
      "Seules les personnes que vous ajoutez ici peuvent se connecter sur votre site.",
    noneWhyDomains: (domains) =>
      `Peuvent se connecter à votre site les personnes qui ont une adresse chez ${domains}, et celles que vous ajoutez ici.`,
    noneWhyShop:
      "Toute personne qui achète dans votre boutique apparaît ici. Vous pouvez aussi en ajouter une.",
    orders: "Commandes",
    lastOrder: "Dernière commande",
    hasBought: "A déjà acheté",
    email: "E-mail",
    phone: "Téléphone",
    language: "Langue",
    account: "Compte",
    hasOne: "Peut se connecter",
    hasNone: "Pas de compte",
    isBlocked: "Bloqué",
    added: "Ajout",

    addedOn: (moment) => `Ajout : ${moment}`,
    joined: (moment) => `Première connexion : ${moment}`,
    neverSignedIn: "Pas encore de connexion",
    invitedOn: (moment) => `Invitation : ${moment}`,
    seeThem: (list) => `Voir dans ${list}`,
    withoutAccount: (names, others) =>
      `Sans compte : ${names}${others ? ` et ${others} de plus` : ""}.`,
    canJoin: "Aura un compte en se connectant avec cette adresse",
    blockedOn: (moment) => `Accès bloqué ${moment}`,
    canInvite: "Pas de compte. Envoyez une invitation pour permettre la connexion.",
    cantSignIn: "Pas de compte, et pas de connexion possible sans adresse e-mail",
    details: "Détails",
    emailFixed:
      "Cette personne s'est déjà connectée. « Changer l'adresse » est dans le menu en haut.",
    address: "Changer l'adresse",
    addressTitle: (name) => `Une autre adresse pour ${name}`,
    addressWhy:
      "Assurez-vous que la demande vient bien de cette personne. Qui lit la nouvelle boîte peut se connecter à sa place.",
    addressEnds: (email) =>
      `Cette personne est déconnectée partout, et ${email} reçoit un e-mail à ce sujet.`,
    newAddress: "Nouvelle adresse e-mail",
    addressChanged: "L'adresse est changée",
    notYours: "Votre rôle ne peut pas modifier ceci",
    saved: "Enregistré",
    changedMeanwhile:
      "La valeur enregistrée a changé. Choisissez la valeur à garder, puis enregistrez à nouveau.",
    previous: "Précédent",
    next: "Suivant",

    tellThem: "Inviter la personne par e-mail",
    tellThemHint: "Elle reçoit un lien vers la page où elle se connecte.",
    addAndInvite: "Ajouter et inviter",
    sendsTo: (email) => `${email} reçoit un e-mail avec un lien pour se connecter.`,
    invited: (email) => `L'invitation est en route vers ${email}`,

    invite: "Envoyer une invitation",
    inviteTitle: (name) => `Inviter ${name} ?`,
    inviteWhy: (email) => `${email} reçoit un lien vers la page de connexion de votre site.`,
    inviteWhyNew: (email) =>
      `${email} reçoit un compte, et un lien vers la page de connexion de votre site.`,
    inviteConfirm: "Envoyer",
    inviteManyTitle: (count) =>
      count === "1" ? "Inviter 1 personne ?" : `Inviter ${count} personnes ?`,
    inviteManyWhy:
      "Chaque personne reçoit un lien vers la page de connexion, et un compte si elle n'en a pas. Sans adresse e-mail, l'invitation n'est pas possible.",

    block: "Bloquer",
    blockTitle: (name) => `Bloquer ${name} ?`,
    blockWhy:
      "Cette personne est déconnectée partout et ne peut plus se connecter tant que vous ne le permettez pas. Ce qui lui appartient reste, et un abonnement continue.",
    blockOthers: (names) =>
      `La même boîte e-mail est aussi celle de ${names}, qui peut encore se connecter.`,
    sameMailbox: "Dans la même boîte e-mail",
    sameMailboxWhy:
      "Un blocage n'en concerne qu'une. Ouvrez l'autre personne pour la bloquer aussi.",
    blocked: (name) => `L'accès ${de(name)} est bloqué`,
    unblock: "Permettre la connexion à nouveau",
    unblockTitle: (name) => `Permettre à ${name} de se connecter à nouveau ?`,
    unblockWhy: "Cette personne retrouve tout comme avant.",
    unblocked: (name) => `${name} peut se connecter à nouveau`,

    copy: "Télécharger les données personnelles",
    fileUnavailable: "Un fichier est indisponible. Réessayez de télécharger la copie.",
    delete: "Supprimer",
    deleteTitle: (name) => `Supprimer la fiche ${de(name)} ?`,
    deleteWhy:
      "Cette personne est déconnectée et perd ses accès. Ce qui lui appartient est supprimé aussi. Personne ne peut le rétablir.",
    deleteWhyNoAccount: "Ce qui lui appartient est supprimé aussi. Personne ne peut le rétablir.",
    deleteManyTitle: (count) =>
      count === "1" ? "Supprimer 1 fiche ?" : `Supprimer ${count} fiches ?`,
    deleteManyWhy:
      "Les personnes connectées sont déconnectées. Ce qui appartient à chacune, et ce qu'elle pouvait ouvrir, disparaît avec sa fiche. Personne ne peut le rétablir.",
    membershipEnds: "Un abonnement s'arrête aussitôt, sans remboursement.",
    membershipsEnd: "Leurs abonnements s'arrêtent aussitôt, sans remboursement.",
    ordersStay:
      "Les commandes restent pour votre comptabilité, sans le nom, l'adresse, l'e-mail ni le téléphone.",
    paymentsStay:
      "Les paiements restent sans les coordonnées de la personne. Les factures et les avoirs émis restent inchangés.",
    messagesStay:
      "Les réponses envoyées depuis ce compte et celles des visiteurs qui indiquent son e-mail comme adresse de réponse seront aussi supprimées.",
    deleteConfirm: (count) => `En supprimer ${count}`,
    deleted: (name) => `La fiche ${de(name)} est supprimée`,

    access: "Ses accès",
    through: (what: string) => `Parce que cette personne fait partie de « ${what} »`,
    accessNone: "Personne ne lui a donné d'accès, et aucun paiement ne lui en ouvre.",
    because: {
      payment: "Payé",
      subscription: "Compris dans un abonnement",
      gift: "Donné par vous ou par le site",
    },
    forGood: "sans limite de temps",
    until: (moment) => `jusqu'à : ${moment}`,
    untilDay: (day) => `jusqu'à la fin de la journée : ${day}`,
    unseen: "Quelque chose que votre rôle ne montre pas",
    everythingIn: (part) => `Tout dans ${part}`,
    oneIn: (title, part) => `${title}, ${part}`,
    everythingHint: "Y compris ce qui s'ajoutera plus tard.",
    give: "Donner un accès…",
    giveTitle: (whom) => `Donner un accès à ${whom}`,
    giveWhy: "Sans paiement. L'accès sur le site est immédiat.",
    giveWhyNoAccount: "Sans paiement. L'accès s'ouvre dès que la personne a un compte.",
    giveManyWhy:
      "Sans paiement. L'accès est immédiat avec un compte. Les autres l'ont dès qu'ils en ont un.",
    giveConfirm: "Donner l'accès",
    part: "Partie du site",
    what: "Que voulez-vous ouvrir ?",
    whatEnds: "Que voulez-vous fermer ?",
    one: "Un seul élément",
    choose: "Choisissez-en un.",
    which: (part) => `Lequel dans ${part} ?`,
    lastDay: "Dernier jour",
    lastDayHint: "Laissez vide si c'est sans limite de temps.",
    given: (name) => `${name} peut l'ouvrir maintenant`,
    givenNoAccount: (name) => `${name} pourra l'ouvrir avec un compte`,
    end: "Retirer l'accès",
    endMany: "Retirer un accès…",
    endTitle: "Retirer cet accès ?",
    endManyTitle: (count) => `Retirer un accès à ${count}`,
    endWhy: (what) =>
      `Cette personne ne peut plus ouvrir « ${what} », sauf si elle l'a aussi payé.`,
    endAllWhy:
      "Ceci retire tout ce qui a été donné dans la même partie. Ce qui a été payé reste ouvert.",
    endManyWhy: "Seul ce qui a été offert est retiré. Ce qui a été payé reste ouvert.",
    endAllManyWhy:
      "Ceci retire tout ce qui a été offert à chaque personne dans la même partie, même un seul élément. Ce qui a été payé reste ouvert.",
    ended: "L'accès est retiré",
  },
});
