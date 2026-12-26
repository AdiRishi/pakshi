import { inLanguages } from "../../i18n/words.ts";

/** What the page of an order says about a courier. */
export const words = inLanguages({
  en: {
    weight: "Weight",
    weightKnown: "With the box. Type what the scale says if that is something else.",
    weightUnknown: "Weigh it with the box. Something in it has no weight on its product page.",
    box: "Box",
    otherBox: "Another size",
    boxOf: (name: string, size: string) => `${name}, ${size}`,
    length: "Length",
    width: "Width",
    height: "Height",
    prices: "How it goes",
    days: (count: number) => (count === 1 ? "1 day" : `${count} days`),
    more: (count: number) => (count === 1 ? "Show 1 more" : `Show ${count} more`),
    buyerPaid: (delivery: string, price: string) =>
      `The buyer chose “${delivery}” and paid ${price} for it.`,
    buyerPaidNothing: (delivery: string) =>
      `The buyer chose “${delivery}” and paid nothing for it.`,
    noPrices: "There is no price to book yet.",
    book: (price: string) => `Book for ${price} and print the label`,
    bookOnly: "Book and print the label",
    costs: (price: string) => `It costs ${price}.`,
    byHand: "Send it another way",
    withCourier: "Book a courier",
    notBooked: (why: string) => `Nothing was booked, so nobody pays. ${why}`,
    notBookedBefore: (courier: string) =>
      `${courier} didn't book it, so nobody pays. Try it again.`,

    stick: "Stick the label on and send it",
    booked: (service: string, courier: string, price: string) =>
      `${service} with ${courier}${price && `, ${price}`}.`,
    send: "Send",
    print: "Print label",
    printAgain: "Print label again",
    oldAddress: "The label has the old address",
    oldAddressWhy: "Somebody has changed the address since. Cancel the label and book it again.",

    asked: (courier: string) => `${courier} hasn't said whether it booked this parcel`,
    askedWhy:
      "Pakshi keeps asking, and this page changes once it knows. Don't send it another way until then, or you may pay twice.",
    askedLong: (courier: string, when: string) =>
      `There is no answer since ${when}. Look at ${courier} whether it has the parcel. If it doesn't, send it another way.`,
    goOn: "Go on with the next order",

    spare: "A label waits that this order doesn't need",
    spareWhy: (booked: string) => `${booked} Cancel it, so that nobody pays for it.`,
    cancel: "Cancel label…",
    cancelTitle: (order: string) => `Cancel the label of order ${order}?`,
    cancelWhy: (courier: string, price: string) =>
      `${courier} gives ${price || "the money"} back if nobody has used it.`,
    cancelSent: (order: string) => `Order ${order} then waits to be sent again.`,
    cancelTold: (name: string) => `${name} has an email already that it's on its way.`,
    cancelConfirm: "Cancel the label",
    cancelling: (courier: string) => `Waiting for ${courier} to cancel the label`,
    cancelWait: "Leave this label off the parcel. This page will update when the courier replies.",
    discard: "Send without waiting for the refund…",
    discardQuestion: "Have you destroyed the old label?",
    discardRisk: (courier: string) =>
      `If ${courier} refuses the refund, you may pay for both labels. You can book another label or send the parcel yourself.`,
    destroyed: "I destroyed the label",
    isCancelled: "Cancellation requested",
    cancelThere: (courier: string) => `Pakshi can't cancel it. Do that at ${courier}.`,

    says: {
      waiting: (courier: string) => `${courier} doesn't have the parcel yet.`,
      sent: (courier: string, when: string) => `${courier} says: on its way, ${when}`,
      refused: (courier: string, when: string) => `${courier} says: refused, ${when}`,
      delivered: (courier: string, when: string) => `${courier} says: delivered, ${when}`,
      back: (courier: string, when: string) => `${courier} says: came back, ${when}`,
      lost: (courier: string, when: string) => `${courier} says: lost, ${when}`,
    },
    saysNothing: (courier: string) => `${courier} hasn't said anything about it yet.`,
    saidSo: (courier: string) => `${courier} said so.`,
    teamSaidSo: "Your team said so.",

    notSetUp: (courier: string) => `${courier} can't book parcels yet`,
    noSender: "Say first from where you send them.",
    noKey: "Its key is missing.",
    ownerDoes: "Somebody who may change the settings has to finish it.",
    openSettings: "Finish it",
    isTest: (courier: string) =>
      `${courier} has a test key. Set a live key to see prices and book a parcel.`,

    waits: { booked: "Label waits", asked: "Waits for the courier" },
  },
  fr: {
    weight: "Poids",
    weightKnown: "Avec le carton. Saisissez ce qu'indique la balance si c'est autre chose.",
    weightUnknown: "Pesez-le avec le carton. Un article n'a pas de poids sur sa page produit.",
    box: "Carton",
    otherBox: "Une autre taille",
    boxOf: (name, size) => `${name}, ${size}`,
    length: "Longueur",
    width: "Largeur",
    height: "Hauteur",
    prices: "Mode d'envoi",
    days: (count) => (count === 1 ? "1 jour" : `${count} jours`),
    more: (count) => (count === 1 ? "En afficher 1 de plus" : `En afficher ${count} de plus`),
    buyerPaid: (delivery, price) => `L'acheteur a choisi « ${delivery} » et l'a payé ${price}.`,
    buyerPaidNothing: (delivery) =>
      `L'acheteur a choisi « ${delivery} » et n'a rien payé pour cela.`,
    noPrices: "Il n'y a pas encore de prix à réserver.",
    book: (price) => `Réserver pour ${price} et imprimer l'étiquette`,
    bookOnly: "Réserver et imprimer l'étiquette",
    costs: (price) => `Cela coûte ${price}.`,
    byHand: "Envoyer autrement",
    withCourier: "Réserver un transporteur",
    notBooked: (why) => `Rien n'a été réservé, donc personne ne paie. ${why}`,
    notBookedBefore: (courier) =>
      `${courier} ne l'a pas réservé, donc personne ne paie. Réessayez.`,

    stick: "Collez l'étiquette et envoyez le colis",
    booked: (service, courier, price) => `${service} avec ${courier}${price && `, ${price}`}.`,
    send: "Envoyer",
    print: "Imprimer l'étiquette",
    printAgain: "Réimprimer l'étiquette",
    oldAddress: "L'étiquette porte l'ancienne adresse",
    oldAddressWhy:
      "Quelqu'un a modifié l'adresse depuis. Annulez l'étiquette et réservez à nouveau.",

    asked: (courier) => `${courier} n'a pas dit si ce colis est réservé`,
    askedWhy:
      "Pakshi continue de demander, et cette page change dès que c'est clair. N'envoyez pas le colis autrement d'ici là, vous pourriez payer deux fois.",
    askedLong: (courier, when) =>
      `Pas de réponse depuis ${when}. Regardez chez ${courier} si le colis y est. Sinon, envoyez-le autrement.`,
    goOn: "Passer à la commande suivante",

    spare: "Une étiquette attend, mais la commande n'en a plus besoin",
    spareWhy: (booked) => `${booked} Annulez-la pour que personne ne la paie.`,
    cancel: "Annuler l'étiquette…",
    cancelTitle: (order) => `Annuler l'étiquette de la commande ${order} ?`,
    cancelWhy: (courier, price) =>
      `${courier} rend ${price || "l'argent"} si personne ne l'a utilisée.`,
    cancelSent: (order) => `La commande ${order} attend alors d'être envoyée à nouveau.`,
    cancelTold: (name) => `${name} a déjà reçu un e-mail qui annonce l'envoi.`,
    cancelConfirm: "Annuler l'étiquette",
    cancelling: (courier) => `En attente de l'annulation de l'étiquette par ${courier}`,
    cancelWait:
      "Ne collez pas cette étiquette sur le colis. Cette page se mettra à jour dès que le transporteur répondra.",
    discard: "Expédier sans attendre le remboursement…",
    discardQuestion: "Avez-vous détruit l'ancienne étiquette ?",
    discardRisk: (courier) =>
      `Si ${courier} refuse le remboursement, vous risquez de payer les deux étiquettes. Vous pourrez réserver une autre étiquette ou expédier le colis vous-même.`,
    destroyed: "J'ai détruit l'étiquette",
    isCancelled: "Annulation demandée",
    cancelThere: (courier) => `Pakshi ne peut pas l'annuler. Faites-le chez ${courier}.`,

    says: {
      waiting: (courier) => `${courier} n'a pas encore le colis.`,
      sent: (courier, when) => `${courier} indique : en route, ${when}`,
      refused: (courier, when) => `${courier} indique : refusé, ${when}`,
      delivered: (courier, when) => `${courier} indique : livré, ${when}`,
      back: (courier, when) => `${courier} indique : revenu, ${when}`,
      lost: (courier, when) => `${courier} indique : perdu, ${when}`,
    },
    saysNothing: (courier) => `${courier} n'a encore rien dit à son sujet.`,
    saidSo: (courier) => `D'après ${courier}.`,
    teamSaidSo: "D'après votre équipe.",

    notSetUp: (courier) => `${courier} ne peut pas encore réserver de colis`,
    noSender: "Indiquez d'abord d'où vous les envoyez.",
    noKey: "Sa clé manque.",
    ownerDoes: "Une personne qui peut modifier les réglages doit terminer.",
    openSettings: "Terminer",
    isTest: (courier) =>
      `${courier} utilise une clé de test. Ajoutez une clé de production pour voir les tarifs et réserver un colis.`,

    waits: { booked: "Étiquette en attente", asked: "Attend le transporteur" },
  },
});
