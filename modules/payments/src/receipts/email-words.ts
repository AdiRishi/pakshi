import type { Texts } from "@repo/pages";

const en = {
  receipt: (title: string) => `Your receipt: ${title}`,
  paid: (amount: string, title: string, date: string) =>
    `We received ${amount} for "${title}" on ${date}.`,
  nothing: (title: string) => `"${title}" is yours. There was nothing to pay today.`,
  credit: (amount: string) => `The time you hadn't used took ${amount} off the price.`,
  tax: (name: string, percent: string, number: string) =>
    `The amount includes ${percent}% ${name}. Our number is ${number}.`,
  renews: (amount: string, every: string, date: string) =>
    `It is paid until ${date}. Then we charge ${amount} ${every}.`,
  renewsByLink: (amount: string, date: string) =>
    `It is paid until ${date}. Before that, we'll email you a link to pay the next ${amount}.`,
  manage: (url: string) => `Stop it, or change your card:\n${url}`,
  starts: (title: string) => `"${title}" starts later`,
  startsWhy: (amount: string, date: string) =>
    `Nothing was charged today. It starts on ${date}, and the first payment of ${amount} is due then.`,
  back: (title: string) => `Your money goes back: ${title}`,
  backWhy: (amount: string, title: string) =>
    `We're giving you back ${amount} for "${title}". It goes to the card or account that you paid with. Banks need up to ten days for that.`,
  disputed: (title: string) => `Your bank took the money back: ${title}`,
  disputedWhy: (amount: string, title: string) =>
    `Your bank took back ${amount} for "${title}", because this payment was disputed. The money comes from your bank, so we don't send it to you again.`,
  late: (amount: string, title: string) =>
    `We received ${amount} for "${title}", but it was no longer available when the money arrived. You get all of it back, to the card or account that you paid with. Banks need up to ten days for that.`,
  failed: (title: string) => `Your payment didn't work: ${title}`,
  failedWhy: (amount: string, title: string) =>
    `Your bank didn't pay ${amount} for "${title}". You haven't been charged.`,
  failedPlan: (date: string) =>
    `We'll try again in the next days. Without a payment, it ends on ${date}.`,
  failedLink: (url: string) => `Pay now, or use another card:\n${url}`,
  failedSale: "What we kept for you is free again. You can start again on our website.",
  toPay: (title: string) => `Time to pay: ${title}`,
  toPayWhy: (amount: string, title: string, date: string) =>
    `The next payment of ${amount} for "${title}" is due on ${date}. Nothing is charged until you approve it.`,
  toPayEnds: (date: string) => `Without a payment, it ends on ${date}.`,
  payHere: (url: string) => `Pay here:\n${url}`,
  stopped: (title: string) => `You stopped "${title}"`,
  stoppedWhy: (date: string) => `It lasts until ${date}, and nothing more will be charged.`,
  stoppedKeep: (url: string) => `If you change your mind before that:\n${url}`,
  over: (title: string) => `"${title}" has ended`,
  overWhy: "We couldn't collect the last payment, so it has ended. You owe nothing.",
};

const fr: typeof en = {
  receipt: (title) => `Votre reçu : ${title}`,
  paid: (amount, title, date) => `Nous avons reçu ${amount} pour « ${title} » le ${date}.`,
  nothing: (title) => `« ${title} » est à vous. Il n'y avait rien à payer aujourd'hui.`,
  credit: (amount) => `Le temps que vous n'aviez pas utilisé a réduit le prix de ${amount}.`,
  tax: (name, percent, number) =>
    `Le montant comprend ${percent} % de ${name}. Notre numéro est ${number}.`,
  renews: (amount, every, date) =>
    `C'est payé jusqu'au ${date}. Ensuite, nous débitons ${amount} ${every}.`,
  renewsByLink: (amount, date) =>
    `C'est payé jusqu'au ${date}. Avant cela, nous vous enverrons un lien pour payer les ${amount} suivants.`,
  manage: (url) => `Pour l'arrêter ou changer de carte :\n${url}`,
  starts: (title) => `« ${title} » commence plus tard`,
  startsWhy: (amount, date) =>
    `Rien n'a été débité aujourd'hui. Cela commence le ${date}, et le premier paiement de ${amount} est dû à cette date.`,
  back: (title) => `Votre remboursement : ${title}`,
  backWhy: (amount, title) =>
    `Nous vous rendons ${amount} pour « ${title} ». L'argent retourne sur la carte ou le compte avec lequel vous avez payé. Les banques ont besoin de dix jours au plus.`,
  disputed: (title) => `Votre banque a repris l'argent : ${title}`,
  disputedWhy: (amount, title) =>
    `Votre banque a repris ${amount} pour « ${title} », car ce paiement a été contesté. L'argent vient de votre banque, nous ne vous le renvoyons donc pas.`,
  late: (amount, title) =>
    `Nous avons reçu ${amount} pour « ${title} », mais ce n'était plus disponible à l'arrivée de l'argent. Tout vous est rendu, sur la carte ou le compte avec lequel vous avez payé. Les banques ont besoin de dix jours au plus.`,
  failed: (title) => `Votre paiement n'a pas fonctionné : ${title}`,
  failedWhy: (amount, title) =>
    `Votre banque n'a pas payé ${amount} pour « ${title} ». Rien n'a été débité.`,
  failedPlan: (date) =>
    `Nous réessaierons dans les prochains jours. Sans paiement, cela se termine le ${date}.`,
  failedLink: (url) => `Pour payer maintenant ou utiliser une autre carte :\n${url}`,
  failedSale:
    "Ce que nous gardions pour vous est de nouveau libre. Vous pouvez recommencer sur notre site.",
  toPay: (title) => `C'est le moment de payer : ${title}`,
  toPayWhy: (amount, title, date) =>
    `Le prochain paiement de ${amount} pour « ${title} » est dû le ${date}. Rien n'est débité sans votre accord.`,
  toPayEnds: (date) => `Sans paiement, cela se termine le ${date}.`,
  payHere: (url) => `Payer ici :\n${url}`,
  stopped: (title) => `Vous avez arrêté « ${title} »`,
  stoppedWhy: (date) => `Cela dure jusqu'au ${date}, et rien d'autre ne sera débité.`,
  stoppedKeep: (url) => `Si vous changez d'avis avant cette date :\n${url}`,
  over: (title) => `« ${title} » est terminé`,
  overWhy:
    "Nous n'avons pas pu encaisser le dernier paiement, c'est donc terminé. Vous ne devez rien.",
};

export const receiptWords: Texts<typeof en> = { en, fr };
