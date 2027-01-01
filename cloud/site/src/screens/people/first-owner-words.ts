import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    firstOwner: "First Studio owner",
    recovery: "Recover Studio ownership",
    title: (site: string) => `First Studio owner of ${site}`,
    settingsWhy: "Invite the person who sets up Studio, if nobody has done that yet.",
    openStudio: "Open Studio",
    maybeDone: "Check whether anyone has set up Studio",
    maybeDoneWhy:
      "This page can't tell. If Studio is already set up, ask a Studio owner to invite you. You can't use this page to replace an owner who left.",
    invite: "Invite the first owner",
    inviteWhy:
      "Studio is where staff edit content and handle orders. Its first owner can do everything there and invites everybody else.",
    points: [
      "The invitation goes by email to the address you enter. You get no access yourself, unless you enter your own.",
      "The site has to be online and set up to send email.",
      "Once somebody accepts, the first setup is closed for good.",
    ],
    address: "Email address of the first owner",
    addressWhy: "Check the spelling. Whoever reads this mailbox can accept the invitation.",
    send: "Send invitation",
    consequence: (site: string) =>
      `This person can become the owner of Studio for ${site}, with access to all its content, customers and orders.`,
    replace: "Replace the invitation",
    replaceWhy:
      "The link of the open invitation stops working, whoever has it. Studio emails a new one to the address you enter.",
    queued: (email: string) => `The invitation for ${email} is queued`,
    queuedWhy: (when: string) =>
      `Studio sends the email next. This page can't see whether it arrives or whether somebody accepts. The invitation expires ${when}.`,
    pending: "An earlier invitation is still open",
    pendingWhy: (email: string, when: string) =>
      `Studio kept it and queued no new email. It may be for somebody other than ${email}, because Studio doesn't say who has it. It expires ${when}.`,
    initialized: "The first setup of this Studio is closed",
    initializedWhy:
      "No invitation was sent. Sign in to Studio if you have an account there, or ask one of its owners to invite you. The setup stays closed even if every owner has left.",
    unknown: "We don't know which invitation is open now",
    unknownWhy:
      "To find out, invite the first owner again. If an invitation is still open, Studio keeps it and sends no second one.",
    changed: "This site moved while the page was open",
    changedWhy: "Check that you still want to choose the first owner of its Studio.",
    startAgain: "Start again",
  },
  fr: {
    firstOwner: "Premier propriétaire de Studio",
    recovery: "Récupérer la propriété de Studio",
    title: (site) => `Premier propriétaire de Studio pour ${site}`,
    settingsWhy: "Invitez la personne qui configure Studio, si personne ne l'a encore fait.",
    openStudio: "Ouvrir Studio",
    maybeDone: "Vérifiez si quelqu'un a déjà configuré Studio",
    maybeDoneWhy:
      "Cette page ne peut pas le savoir. Si Studio est déjà configuré, demandez à un propriétaire de Studio de vous inviter. Cette page ne permet pas de remplacer un propriétaire qui est parti.",
    invite: "Inviter le premier propriétaire",
    inviteWhy:
      "Dans Studio, l'équipe modifie le contenu et traite les commandes. Le premier propriétaire peut tout y faire et invite les autres personnes.",
    points: [
      "L'invitation part par e-mail à l'adresse que vous saisissez. Vous n'obtenez aucun accès vous-même, sauf si vous saisissez la vôtre.",
      "Le site doit être en ligne et configuré pour envoyer des e-mails.",
      "Dès que quelqu'un accepte, la première configuration est close pour de bon.",
    ],
    address: "Adresse e-mail du premier propriétaire",
    addressWhy:
      "Vérifiez l'orthographe. Toute personne qui lit cette boîte e-mail peut accepter l'invitation.",
    send: "Envoyer l'invitation",
    consequence: (site) =>
      `Cette personne peut devenir propriétaire de Studio pour ${site}, avec accès à tout le contenu, aux clients et aux commandes.`,
    replace: "Remplacer l'invitation",
    replaceWhy:
      "Le lien de l'invitation en cours ne fonctionne plus, quelle que soit la personne qui l'a reçu. Studio en envoie un nouveau à l'adresse que vous saisissez.",
    queued: (email) => `L'invitation pour ${email} est en file d'attente`,
    queuedWhy: (when) =>
      `Studio envoie ensuite l'e-mail. Cette page ne peut pas voir s'il arrive ni si quelqu'un accepte. L'invitation expire ${when}.`,
    pending: "Une invitation précédente est encore en cours",
    pendingWhy: (email, when) =>
      `Studio l'a conservée et n'a préparé aucun nouvel e-mail. Elle peut être destinée à une autre personne que ${email}, car Studio ne dit pas qui l'a reçue. Elle expire ${when}.`,
    initialized: "La première configuration de ce Studio est close",
    initializedWhy:
      "Aucune invitation n'a été envoyée. Connectez-vous à Studio si vous y avez un compte, ou demandez à l'un de ses propriétaires de vous inviter. La configuration reste close même si tous les propriétaires sont partis.",
    unknown: "Nous ne savons pas quelle invitation est en cours",
    unknownWhy:
      "Pour le savoir, invitez à nouveau le premier propriétaire. Si une invitation est encore en cours, Studio la conserve et n'en envoie pas de deuxième.",
    changed: "Ce site a changé de place pendant que la page était ouverte",
    changedWhy: "Vérifiez que vous voulez toujours choisir le premier propriétaire de son Studio.",
    startAgain: "Recommencer",
  },
});
