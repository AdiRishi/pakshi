import { inLanguages } from "../i18n/words.ts";
import type { Payment, PayoutLine } from "./data.ts";

type Attempt = Payment["attempts"][number];

const attemptStates: Readonly<Record<Attempt["state"], string>> = {
  asked: "No answer yet",
  open: "Waits for the buyer",
  processing: "The bank takes its time",
  late: "Given up",
  paid: "Paid",
  failed: "Not paid",
};
const attemptKinds: Readonly<Record<Attempt["kind"], string>> = {
  checkout: "On the payment page",
  charge: "Charged by Pakshi",
  scheduled: "Charged by the provider's own schedule",
};
const payoutStates: Readonly<Record<PayoutLine["state"], string>> = {
  reported: "To check",
  arrived: "On the bank statement",
  missing: "Not on the bank statement",
  failed: "Sent back by the bank",
};

/** For a single payment and for a payout: what is known about the money, and from whom. */
export const words = inLanguages({
  en: {
    paid: "Paid",
    refunded: "Went back",
    kept: "Kept",
    fees: "Fees",

    unsure: "Nobody knows yet if this was paid",
    unsureWhy: (provider: string, since: string, next: string) =>
      `${provider} hasn't answered since ${since}. Don't ask the buyer to pay again before it does. Pakshi asks again ${next}.`,
    theProvider: "The payment provider",
    mayBePaid: "The buyer may have paid already",
    mayBePaidWait: "Don't ask them to pay again before that is clear.",
    mayBePaidSee: "The payment says what is known.",
    seePayment: "See the payment",
    lookAgain: "Ask again now",
    looked: "Asked again",

    attempts: "Attempts",
    attemptState: attemptStates,
    attemptKind: attemptKinds,
    lateUntil: (when: string) => `Money can still arrive until ${when}. It goes back then.`,
    looksAt: (when: string) => `Pakshi asks again: ${when}`,
    copyReference: "Copy the reference",
    notedAt: (when: string) => `Written down ${when}`,
    doneAt: (when: string) => `Went back ${when}`,
    otherPayment: "The other payment",

    settled: "Paid out to you",
    settledWhy: "What the provider sent to your bank account. Its fee comes off each amount.",
    settledKind: { payment: "Payment", back: "Refund or dispute" },
    fee: (amount: string) => `Fee ${amount}`,
    payoutOf: (day: string) => `Payout of ${day}`,

    agreed: "What they agreed to",
    agreedAt: "Agreed on",
    agreedBy: "By",
    price: "Price",
    firstPrice: "First payment",
    renews: "Renews by itself",
    renewsUpTo: (amount: string) => `Yes, up to ${amount} each time`,
    renewsNot: "No. They pay each time.",
    noAgreement: "Nobody was asked for this one. It follows from their subscription.",
    period: "Pays for",
    fromTo: (from: string, until: string) => `${from} to ${until}`,
    seePlan: "See the subscription",
    provider: "Provider",

    payoutTitle: (day: string) => `Payout of ${day}`,
    payoutState: payoutStates,
    paidOutOn: "Paid out on",
    sentBackOn: "Sent back on",
    sentBack: (day: string) => `Sent back on ${day}`,
    checkedBy: "Compared by",
    checkedOn: (name: string, when: string) => `${name}, ${when}`,
    reference: "Reference",
    check: "Is it on your bank statement?",
    checkWhy: (amount: string, reference: string) =>
      `Look for ${amount} with the reference ${reference}. The provider can't see your bank account, so only you can say that it arrived.`,
    found: "It's there",
    notFound: "It isn't there",
    foundAfterAll: "It's there after all",
    notThereAfterAll: "It isn't there after all",
    foundDone: "Noted. It has arrived",
    notFoundDone: "It's on your list now",
    items: "What was in it",
    onlyFirst: (shown: string, all: string) =>
      `The first ${shown} of ${all}. The file has all of them.`,
    item: { payment: "Payment", back: "Refund or dispute", other: "Not in your payments" },

    unchecked: "To check",
    toLookAt: "To look at",
    compared: "On the bank statement",
    didntArrive: "Didn't arrive",
    ofPayments: (count: string, isOne: boolean) => `${count} ${isOne ? "payment" : "payments"}`,
    showAll: (count: string) => `Show all ${count}`,

    checked: (provider: string) => `I looked at ${provider}, and it wasn't paid there`,
    checkedHint: (provider: string) =>
      `${provider} doesn't answer Pakshi at the moment. If they paid there too, that money has to go back to them.`,
    nothingYet: "Nothing was paid yet.",
    allPayments: "See all of them",
    askReview: (amount: string, title: string, to: string, day: string) =>
      `${to} gets an email that asks for ${amount} for “${title}” by ${day}.`,
  },
  fr: {
    paid: "Payé",
    refunded: "Rendu",
    kept: "Gardé",
    fees: "Frais",

    unsure: "Personne ne sait encore si ceci est payé",
    unsureWhy: (provider: string, since: string, next: string) =>
      `${provider} ne répond pas depuis ${since}. Ne demandez pas à l'acheteur de payer de nouveau avant sa réponse. Pakshi redemande ${next}.`,
    theProvider: "Le prestataire de paiement",
    mayBePaid: "L'acheteur a peut-être déjà payé",
    mayBePaidWait: "Ne demandez pas un deuxième paiement avant de le savoir.",
    mayBePaidSee: "La page du paiement dit ce qui est connu.",
    seePayment: "Voir le paiement",
    lookAgain: "Redemander maintenant",
    looked: "Demande renvoyée",

    attempts: "Tentatives",
    attemptState: {
      asked: "Pas encore de réponse",
      open: "En attente de l'acheteur",
      processing: "La banque prend son temps",
      late: "Abandonné",
      paid: "Payé",
      failed: "Pas payé",
    },
    attemptKind: {
      checkout: "Sur la page de paiement",
      charge: "Débité par Pakshi",
      scheduled: "Débité selon le calendrier du prestataire",
    },
    lateUntil: (when: string) =>
      `De l'argent peut encore arriver jusqu'au ${when}. Il est alors remboursé.`,
    looksAt: (when: string) => `Pakshi redemande : ${when}`,
    copyReference: "Copier la référence",
    notedAt: (when: string) => `Noté ${when}`,
    doneAt: (when: string) => `Rendu ${when}`,
    otherPayment: "L'autre paiement",

    settled: "Versé sur votre compte",
    settledWhy:
      "Ce que le prestataire a envoyé sur votre compte bancaire. Ses frais sont déduits de chaque montant.",
    settledKind: { payment: "Paiement", back: "Remboursement ou litige" },
    fee: (amount: string) => `Frais ${amount}`,
    payoutOf: (day: string) => `Versement du ${day}`,

    agreed: "Ce qui a été accepté",
    agreedAt: "Accepté le",
    agreedBy: "Par",
    price: "Prix",
    firstPrice: "Premier paiement",
    renews: "Renouvellement automatique",
    renewsUpTo: (amount: string) => `Oui, jusqu'à ${amount} à chaque fois`,
    renewsNot: "Non. L'acheteur paie à chaque fois.",
    noAgreement: "Personne n'a été interrogé pour celui-ci. Il découle de l'abonnement.",
    period: "Paie pour",
    fromTo: (from: string, until: string) => `du ${from} au ${until}`,
    seePlan: "Voir l'abonnement",
    provider: "Prestataire",

    payoutTitle: (day: string) => `Versement du ${day}`,
    payoutState: {
      reported: "À vérifier",
      arrived: "Sur le relevé bancaire",
      missing: "Absent du relevé bancaire",
      failed: "Renvoyé par la banque",
    },
    paidOutOn: "Versé le",
    sentBackOn: "Renvoyé le",
    sentBack: (day: string) => `Renvoyé le ${day}`,
    checkedBy: "Comparé par",
    checkedOn: (name: string, when: string) => `${name}, ${when}`,
    reference: "Référence",
    check: "Est-il sur votre relevé bancaire ?",
    checkWhy: (amount: string, reference: string) =>
      `Cherchez ${amount} avec la référence ${reference}. Le prestataire ne voit pas votre compte bancaire : vous seul pouvez dire que l'argent est arrivé.`,
    found: "Il y est",
    notFound: "Il n'y est pas",
    foundAfterAll: "Il y est finalement",
    notThereAfterAll: "Il n'y est finalement pas",
    foundDone: "C'est noté. Il est arrivé",
    notFoundDone: "Il est maintenant sur votre liste",
    items: "Ce qu'il contenait",
    onlyFirst: (shown: string, all: string) =>
      `Les ${shown} premiers sur ${all}. Le fichier les contient tous.`,
    item: {
      payment: "Paiement",
      back: "Remboursement ou litige",
      other: "Absent de vos paiements",
    },

    unchecked: "À vérifier",
    toLookAt: "À examiner",
    compared: "Sur le relevé bancaire",
    didntArrive: "Pas arrivé",
    ofPayments: (count: string, isOne: boolean) => `${count} ${isOne ? "paiement" : "paiements"}`,
    showAll: (count: string) => `Afficher les ${count}`,

    checked: (provider: string) => `J'ai regardé chez ${provider} : rien n'y a été payé`,
    checkedHint: (provider: string) =>
      `${provider} ne répond pas à Pakshi en ce moment. Si un paiement y a aussi été fait, cet argent est à rembourser.`,
    nothingYet: "Rien n'a encore été payé.",
    allPayments: "Tout voir",
    askReview: (amount: string, title: string, to: string, day: string) =>
      `${to} reçoit un e-mail qui demande ${amount} pour « ${title} », à payer au plus tard le ${day}.`,
  },
});
