import type { Language, Texts } from "@repo/pages";

import type { Every } from "../rules/periods.ts";

const en = {
  aMonth: "a month",
  aYear: "a year",
  dueNow: "To pay now",
  dueOn: (date: string) => `To pay on ${date}`,
  nothingNow: "Nothing is charged today.",
  first: (amount: string, date: string) => `The first payment of ${amount} is on ${date}.`,
  coveredUntil: (date: string) => `The time you haven't used pays for this until ${date}.`,
  freeUntil: (date: string) => `It's free until ${date}.`,
  less: "Less the time you haven't used",
  after: (amount: string, every: string, date: string) =>
    `Then ${amount} ${every}, from ${date} on, until you stop it. You can stop it at any time with the link in your receipt.`,
  afterByLink: (amount: string, every: string, date: string) =>
    `Then ${amount} ${every}, from ${date} on. We'll email you a link each time, and nothing is charged without you.`,
  stopsNow: (plan: string) => `This takes the place of "${plan}", which stops now.`,
  stopsOn: (plan: string, date: string) =>
    `This takes the place of "${plan}", which stops on ${date}.`,
  stopsOthers: (plans: string) =>
    `You already pay for everything in this, with ${plans}. If you go on, they stop at the end of what you've paid for.`,
  besideAsk: (plans: string) => `You also pay for ${plans}. What should happen to it?`,
  besideStop: (date: string) => `Stop it on ${date}`,
  besideKeep: "Keep both",
  besideMissing: "Choose one of the two.",
  email: "Email address",
  emailHelp: "For your receipt.",
  emailWrong: "Write an email address, such as asha@example.com.",
  name: "Name",
  pay: (amount: string) => `Pay ${amount}`,
  agree: "Agree and go on",
  back: "Go back without paying",
  changed: "The numbers have changed since you opened this page. Please look at them again.",
  tryLater:
    "The payment page can't be reached at the moment, and you haven't been charged. Please try again in a few minutes.",
  gone: "This is no longer available",
  goneWhy: "Somebody else was faster, or it was cancelled. You haven't been charged.",
  goneBack: "Go back to the website",
  tooLate: "Your money goes back",
  tooLateWhy:
    "You paid, but it was no longer available when the money arrived. You get all of it back, and an email about it.",
  closed: "This payment was cancelled",
  closedWhy: "There is nothing to pay here any more.",
  missing: "There is no such payment",
  missingWhy: "Check that you have the whole address, or start again on the website.",
  owned: "You have this already",
  ownedWhy: (plans: string) =>
    `You own this for good, so there is nothing to pay. You still pay for ${plans}. Do you want to stop that?`,
  ownedStop: (date: string) => `Stop it on ${date}`,
  ownedKeep: "Keep it",
  other: "This belongs to another account",
  otherWhy: "Sign in with the account that it was made for.",
  signIn: "Sign in",
  leaving: "On to the payment",
  leavingWhy: "The payment page should open by itself.",
  open: "Open the payment page",
  embedded: "Your payment",
  havePaid: "I have paid",
  waiting: "One moment",
  waitingWhy: "We're waiting for an answer from your bank. You can leave this page open.",
  waitingLong:
    "This takes longer than usual. We'll email you as soon as we know, so you can close this page.",
  onItsWay: "Your payment is on its way",
  onItsWayWhy: "Your bank needs some time for it. We'll email you when it has arrived.",
  goOn: "Go on",
  plan: "Your subscription",
  plans: "Subscriptions",
  lasts: (date: string) => `It is paid until ${date}.`,
  starts: (date: string) => `It starts on ${date}.`,
  paused: "Nothing is charged for this at the moment.",
  renews: (amount: string, date: string, card: string) =>
    `${amount} will be charged on ${date} with ${card}.`,
  renewsByLink: (amount: string, date: string) =>
    `The next payment of ${amount} is due on ${date}. We'll email you a link.`,
  off: (date: string) => `It ends on ${date}. Nothing more will be charged.`,
  failed: "The last payment didn't work.",
  payNow: (amount: string) => `Pay ${amount} now`,
  over: "It has ended.",
  stop: "Stop the subscription",
  stopWhy: (date: string) =>
    `If you stop it, you keep everything until ${date}, and nothing more is charged.`,
  keep: "Keep it after all",
  card: "Use another card",
  cardOnce: "Use another card next time",
  cardOnceWhy: "We'll email you a link for the next payment, and you choose the card there.",
  cardSaved: "Your card is changed.",
  stopped: "It won't renew.",
  kept: "It goes on as before.",
  payments: "Payments",
  none: "There are no payments yet.",
  refunded: (amount: string) => `${amount} went back`,
  processing: "on its way",
  manage: "Change or stop it",
};

const fr: typeof en = {
  aMonth: "par mois",
  aYear: "par an",
  dueNow: "À payer maintenant",
  dueOn: (date) => `À payer le ${date}`,
  nothingNow: "Rien n'est débité aujourd'hui.",
  first: (amount, date) => `Le premier paiement de ${amount} aura lieu le ${date}.`,
  coveredUntil: (date) => `Le temps que vous n'avez pas utilisé couvre ceci jusqu'au ${date}.`,
  freeUntil: (date) => `C'est gratuit jusqu'au ${date}.`,
  less: "Moins le temps que vous n'avez pas utilisé",
  after: (amount, every, date) =>
    `Ensuite ${amount} ${every}, à partir du ${date}, jusqu'à ce que vous l'arrêtiez. Vous pouvez l'arrêter à tout moment avec le lien de votre reçu.`,
  afterByLink: (amount, every, date) =>
    `Ensuite ${amount} ${every}, à partir du ${date}. Nous vous enverrons chaque fois un lien, et rien n'est débité sans vous.`,
  stopsNow: (plan) => `Ceci remplace « ${plan} », qui s'arrête maintenant.`,
  stopsOn: (plan, date) => `Ceci remplace « ${plan} », qui s'arrête le ${date}.`,
  stopsOthers: (plans) =>
    `Vous payez déjà pour tout ce que ceci contient, avec ${plans}. Si vous continuez, ils s'arrêtent à la fin de ce que vous avez payé.`,
  besideAsk: (plans) => `Vous payez aussi pour ${plans}. Que faut-il en faire ?`,
  besideStop: (date) => `L'arrêter le ${date}`,
  besideKeep: "Garder les deux",
  besideMissing: "Choisissez l'une des deux réponses.",
  email: "Adresse e-mail",
  emailHelp: "Pour votre reçu.",
  emailWrong: "Indiquez une adresse e-mail, comme asha@example.com.",
  name: "Nom",
  pay: (amount) => `Payer ${amount}`,
  agree: "Accepter et continuer",
  back: "Revenir sans payer",
  changed:
    "Les montants ont changé depuis que vous avez ouvert cette page. Vérifiez-les à nouveau.",
  tryLater:
    "La page de paiement est injoignable pour le moment, et rien n'a été débité. Réessayez dans quelques minutes.",
  gone: "Ce n'est plus disponible",
  goneWhy: "Quelqu'un d'autre a été plus rapide, ou c'est annulé. Rien n'a été débité.",
  goneBack: "Revenir au site",
  tooLate: "Vous êtes remboursé",
  tooLateWhy:
    "Vous avez payé, mais ce n'était plus disponible à l'arrivée de l'argent. Tout vous est rendu, et vous recevrez un e-mail à ce sujet.",
  closed: "Ce paiement a été annulé",
  closedWhy: "Il n'y a plus rien à payer ici.",
  missing: "Ce paiement n'existe pas",
  missingWhy: "Vérifiez que l'adresse est complète, ou recommencez sur le site.",
  owned: "Vous l'avez déjà",
  ownedWhy: (plans) =>
    `Ceci vous appartient pour de bon, il n'y a donc rien à payer. Vous payez encore pour ${plans}. Voulez-vous l'arrêter ?`,
  ownedStop: (date) => `L'arrêter le ${date}`,
  ownedKeep: "Le garder",
  other: "Ceci appartient à un autre compte",
  otherWhy: "Connectez-vous avec le compte pour lequel il a été créé.",
  signIn: "Se connecter",
  leaving: "Vers le paiement",
  leavingWhy: "La page de paiement devrait s'ouvrir d'elle-même.",
  open: "Ouvrir la page de paiement",
  embedded: "Votre paiement",
  havePaid: "J'ai payé",
  waiting: "Un instant",
  waitingWhy: "Nous attendons la réponse de votre banque. Vous pouvez laisser cette page ouverte.",
  waitingLong:
    "Cela prend plus de temps que d'habitude. Nous vous écrirons dès que nous le saurons, vous pouvez donc fermer cette page.",
  onItsWay: "Votre paiement est en route",
  onItsWayWhy: "Votre banque a besoin d'un peu de temps. Nous vous écrirons quand il sera arrivé.",
  goOn: "Continuer",
  plan: "Votre abonnement",
  plans: "Abonnements",
  lasts: (date) => `Il est payé jusqu'au ${date}.`,
  starts: (date) => `Il commence le ${date}.`,
  paused: "Rien n'est débité pour ceci en ce moment.",
  renews: (amount, date, card) => `${amount} seront débités le ${date} avec ${card}.`,
  renewsByLink: (amount, date) =>
    `Le prochain paiement de ${amount} est dû le ${date}. Nous vous enverrons un lien.`,
  off: (date) => `Il se termine le ${date}. Rien d'autre ne sera débité.`,
  failed: "Le dernier paiement n'a pas fonctionné.",
  payNow: (amount) => `Payer ${amount} maintenant`,
  over: "Il est terminé.",
  stop: "Arrêter l'abonnement",
  stopWhy: (date) =>
    `Si vous l'arrêtez, vous gardez tout jusqu'au ${date}, et rien d'autre n'est débité.`,
  keep: "Le garder finalement",
  card: "Utiliser une autre carte",
  cardOnce: "Utiliser une autre carte la prochaine fois",
  cardOnceWhy:
    "Nous vous enverrons un lien pour le prochain paiement, et vous y choisirez la carte.",
  cardSaved: "Votre carte est changée.",
  stopped: "Il ne sera pas renouvelé.",
  kept: "Il continue comme avant.",
  payments: "Paiements",
  none: "Il n'y a pas encore de paiements.",
  refunded: (amount) => `${amount} remboursés`,
  processing: "en route",
  manage: "Le modifier ou l'arrêter",
};

export const words: Texts<typeof en> = { en, fr };

export const everyWord = (every: Every, { texts }: Language) =>
  every === "month" ? words[texts].aMonth : words[texts].aYear;

/** Several names in a sentence, such as `"Coast" and "Fens"`. */
export const listOf = (names: readonly string[], { tag }: Language) =>
  new Intl.ListFormat(tag, { type: "conjunction" }).format(names.map((name) => `"${name}"`));
