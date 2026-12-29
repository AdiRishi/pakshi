import { de } from "../../i18n/french.ts";
import { inLanguages } from "../../i18n/words.ts";

/** What the list and the page of an order say. */
export const words = inLanguages({
  en: {
    order: (number: string) => `Order ${number}`,
    lists: {
      to_send: "To send",
      to_collect: "To collect",
      to_decide: "To decide",
      drafts: "Drafts",
      unpaid: "Unpaid",
      sent: "Sent",
      all: "All",
    },
    none: {
      to_send: "Everything is sent",
      to_collect: "Nobody has anything to collect",
      to_decide: "No parcel waits for you",
      drafts: "No draft orders",
      unpaid: "Every order is paid",
      sent: "Nothing is sent yet",
      all: "No orders yet",
    },
    noOrders: "No orders yet",
    noOrdersWhy: "New orders show up here as soon as they are paid.",
    search: "Search by number, name, email or phone",
    number: "Order",
    when: "When",
    town: "Town",
    printSlips: "Print slips",
    sendMany: (count: string) => `Send ${count}`,
    sendManyTitle: (count: number, shown: string) =>
      count === 1 ? "Send 1 order" : `Send ${shown} orders`,
    sendManyWhy: "Scan one number after the other, or paste a whole column.",
    sendManyEmails: (count: number, shown: string) =>
      count === 1 ? "The buyer gets an email." : `${shown} buyers get an email.`,
    trackingOf: (number: string) => `Tracking number of order ${number}`,
    twice: "This number is there twice.",
    tooMany: (numbers: number, orders: number) =>
      `There are ${numbers} numbers for ${orders} order${orders === 1 ? "" : "s"}. Copy only the numbers, without their heading.`,
    onlyNumbers: "Copy only the column with the numbers, without its heading.",
    oneTooMany:
      "You scanned one more than there are orders. Check that each number is at the right order.",
    goneTitle: "Somebody was faster with these",
    notNow: "Not now",
    sendWithoutTitle: (count: number, shown: string) =>
      count === 1
        ? "Send one without a tracking number?"
        : `Send ${shown} without a tracking number?`,
    sendWithoutWhy: "Their buyers can't follow the parcel. You can add the number later.",
    areSent: (count: number, shown: string) =>
      count === 1 ? "1 order is sent" : `${shown} orders are sent`,
    markDelivered: (count: string) => `Mark ${count} as delivered`,
    areOthers: (count: number, shown: string) =>
      count === 1
        ? "1 order was left alone. It isn't on its way."
        : `${shown} orders were left alone. They aren't on their way.`,
    selectionChanged: "The orders changed. Review the list and select them again.",
    areDelivered: (count: number, shown: string) =>
      count === 1 ? "1 order is delivered" : `${shown} orders are delivered`,
    areTakenBack: (count: number, shown: string) =>
      count === 1 ? "1 order waits again." : `${shown} orders wait again.`,
    notTakenBack: (count: number, shown: string) =>
      count === 1 ? "1 order wasn't taken back" : `${shown} orders weren't taken back`,

    withoutNumber: "An order without a number",
    status: {
      started: "Went on to pay",
      unpaid: "Unpaid",
      to_send: "To send",
      to_collect: "To get ready",
      ready: "Ready to collect",
      part_sent: "Part sent",
      sent: "Sent",
      not_delivered: "Not delivered",
      delivered: "Delivered",
      collected: "Collected",
      cancelled: "Cancelled",
    },
    missing: (count: number) => `${count} missing`,
    placed: (when: string, name: string) => `${when}, ${name}`,
    before: "The order before",
    after: "The next order",
    printSlip: "Print slip",
    refund: "Refund…",

    send: "Send",
    sendTitle: (count: number, isRest: boolean) =>
      isRest
        ? "Pack the rest and send it"
        : count === 1
          ? "Pack it and send it"
          : `Pack ${count} items and send them`,
    sendPart: "Send only a part…",
    restWaits: (count: number) =>
      count === 1 ? "1 item stays here for later." : `${count} items stay here for later.`,
    parcels: "Parcels",
    parcel: (number: number) => `Parcel ${number}:`,
    parcelActions: (number: number) => `What to do with parcel ${number}`,
    tracking: "Tracking number",
    trackingHint: "Scan it or type it. A whole link works too. Leave it empty if there is none.",
    sendWhy: (name: string) => `${name} gets an email that it's on its way.`,
    wasFaster: (order: string, tracking: string) =>
      `Somebody has changed order ${order} in the meantime, so you didn't send it.${tracking && ` Your number ${tracking} isn't saved.`}`,
    missingWhy: (count: number) =>
      count === 1
        ? "One of these isn't there. Buyers have paid for more than there is."
        : `${count} of these aren't there. Buyers have paid for more than there is.`,
    getReady: "Get it ready",
    ready: "Ready to collect",
    readyWhy: (name: string) => `${name} gets an email that says where and when to come for it.`,
    waitsForBuyer: (name: string) => `Hand it over when ${name} comes`,
    toldReady: (when: string) => `They got the email: ${when}`,
    notTold: "They haven't got an email about it.",
    collected: "Collected",
    alreadyCollected: "It's collected already",

    held: "Payment in dispute",
    heldWhy: "Do not collect the balance or release the goods until the bank resolves the dispute.",
    kept: "Retained",
    waitsForPayment: "Awaiting payment",
    waitsForPaymentWhy: "Wait for confirmation before packing.",
    balanceDue: (amount: string) => `${amount} still to pay`,
    balanceSent:
      "The buyer can pay the balance through the link in their email. Wait for confirmation before packing.",
    balanceDeclined:
      "The bank declined the balance payment. The buyer can try again with the same link.",
    payBy: (day: string) => `To pay by ${day}`,
    payByWhy: "Its things are kept until then. After that Pakshi cancels it.",
    payByPacked: "The last day to pay is over",
    payByPackedWhy: "Ask the buyer, or cancel the order.",
    copyLink: "Copy the link to pay",
    left: (name: string) => `${name} went on to pay and left`,
    leftWhy: "Nothing is kept for them any more. This goes 30 days after they were here.",

    parcelIsBack: (number: number) => `Parcel ${number} came back`,
    parcelIsLost: (number: number) => `Parcel ${number} is lost`,
    strandedWhy: "Nobody sends its things again until you decide.",
    parcelArrived: (number: number) => `Parcel ${number} arrived after all`,
    arrivedAgain: "Its things were to be sent again. That is taken back, so don't pack them.",
    arrivedTwice: "Its things have left once more, so the buyer gets them twice.",
    arrivedCancelled: "Its things were cancelled, so the buyer may have them for nothing.",
    seen: "I've seen it",
    lookWhy: "Look into it and say what of it can be sold. Until then nobody can buy any of it.",
    sayUnfit: "Say what can be sold…",
    sendAgain: "Send again",
    waitsAgain: (order: string) => `Order ${order} waits to be sent again`,
    cancelParcel: "Cancel these items…",
    cancelParcelTitle: "Cancel what was in the parcel",
    cancelParcelHelp: (things: string) => `${things}. What can be sold goes back into the stock.`,
    reports: {
      sent: "It's still on its way",
      delivered: "It was delivered",
      refused: "The buyer refused it",
      back: "It came back…",
      lost: "It got lost",
    },
    reportedAt: {
      delivered: (when: string) => `Delivered: ${when}`,
      refused: (when: string) => `Refused at the door: ${when}`,
      back: (when: string) => `Came back: ${when}`,
      lost: (when: string) => `Lost: ${when}`,
    },
    isReported: "Saved",
    unfit: (count: number) =>
      count === 1 ? "1 can't be sold any more." : `${count} can't be sold any more.`,
    correctUnfit: "Correct what can be sold…",
    unfitHelp: "How many of these can't you sell any more? Leave it at 0 if everything is fine.",
    decided: {
      again: "Its things are to be sent again, or were.",
      cancelled: "Its things are cancelled.",
    },
    isGoneMeanwhile: (order: string) =>
      `Somebody else has finished order ${order} while you had it open, so nothing of yours was sent.`,

    whereIsIt: "Where is it?",
    sentAt: (when: string) => `Sent: ${when}`,
    collectedAt: (when: string) => `Collected: ${when}`,
    told: "The buyer got the email.",
    isTold: "The buyer gets an email in a moment.",
    wasNotTold: "The buyer got no email about it.",
    follow: "Follow the parcel",
    copyTracking: "Copy the tracking number",
    noTracking: "It has no tracking number.",
    correct: "Correct number…",
    add: "Add number…",
    correctTitle: "Tracking number",
    tellAgain: (name: string) => `Send ${name} the email again`,
    tellAgainHint: "It has this number then.",

    isSent: (number: string) => `Order ${number} is sent`,
    isReady: (number: string) => `Order ${number} is ready to collect`,
    isCollected: (number: string) => `Order ${number} is collected`,
    takeBack: "Take back",
    isTakenBack: (number: string) => `Order ${number} waits again. The buyer gets no email.`,
    not: {
      ready: "It isn't ready after all",
      sent: "It wasn't sent after all",
      collected: "It wasn't collected after all",
    },

    items: "Items",
    wish: (note: string) => `The buyer's wish: ${note}`,
    sentOf: (sent: number, waits: number) => `${sent} sent, ${waits} to send`,
    isGone: "Already sent",
    didNotArrive: (count: number) => `${count} didn't arrive`,
    wasLeftOut: (count: number) => `${count} left out`,
    cameBack: (count: number) => `${count} came back`,
    waitsUntil: (day: string) => `Waits until ${day}`,
    itemsMissing: (count: number) => `${count} missing`,
    code: (code: string) => `Discount ${code}`,
    delivery: "Delivery",
    free: "Free",
    nothingToPrint: "Nobody has paid these orders, so they have no slip.",
    total: "Total",
    tax: "Tax in the total",
    refunded: "Refunded",
    goesBack: "Refund on its way",

    cash: "Cash on delivery",
    cashIsDue: (amount: string) => `${amount} still to pay at the door`,
    cashIsThere: "The couriers have brought all of it.",
    toCollect: (amount: string) => `The courier asks for ${amount} at the door.`,
    collectsCash: (amount: string) => `To collect at the door: ${amount}`,
    broughtCash: (amount: string) => `Paid at the door: ${amount}`,
    deliverTo: "Deliver to",
    collects: "The buyer collects it",
    copyAddress: "Copy the address",
    buyer: "Buyer",
    erasedBuyer: "Deleted buyer",
    erased: "This person was deleted, so their name and address are gone.",
    allOf: (name: string) => `All orders of ${name}`,
    payment: "Payment",
    seePayment: "See the payment",
    state: "Status",
    invoices: "Invoices",

    changeAddress: "Change address…",
    changeBuyer: "Change name or email…",
    changeTitle: "Change address",
    changeBuyerTitle: "Change name or email",
    changeHelp: "Emails about this order go to the email address here.",
    countryStays: (country: string) =>
      `It goes to ${country}. The buyer paid the delivery to there.`,
    save: "Save",
    saved: "Saved",
    fields: { name: "Name", email: "Email", phone: "Phone", address: "Address" },

    newLink: "Send a new link…",
    newLinkTitle: "Send the buyer a new link?",
    newLinkWhy: (name: string) =>
      `${name} gets an email with a new link to this order. The link in the emails so far stops working, for whoever has it.`,
    newLinkSend: "Send a new link",
    newLinkSent: "The new link is on its way",

    cancel: "Cancel order…",
    cancelTitle: (number: string) => `Cancel order ${number}?`,
    cancelConfirm: "Cancel the order",
    refundAndCancel: "Refund and cancel",
    cancelRestocks: "Everything in it goes back into the stock.",
    cancelRestocksRest: "What hasn't been sent goes back into the stock.",
    cancelSent:
      "What was sent isn't in the stock. When its parcel comes back, say so at the parcel.",
    cancelCash: "Nobody has paid anything yet, so no money goes back.",
    cancelUnpaid: "Nobody can pay it any more. Money that still arrives goes back by itself.",
    isCancelled: (number: string) => `Order ${number} is cancelled`,

    return: "Return…",
    leaveOut: "Leave something out…",
    returnTitle: "Return",
    leaveOutTitle: "Leave something out",
    returnHelp: "For what came back, or got lost on the way.",
    leaveOutHelp: "For what you can't send after all. The rest of the order still waits.",
    howMany: (most: number) => `of ${most}`,
    nothing: "Choose at least one item.",
    restock: "Back into the stock",
    restockHint: "Leave this out for something broken or lost.",
    money: "Money",
    withRefund: "Refund",
    noRefund: "No refund",
    amount: "Amount",
    amountHint: (most: string) =>
      `What the buyer paid for them, without the delivery. At most ${most}.`,
    noMoney: "No money goes back.",
    rather: "Nothing would be left to send, so cancel the order instead.",
    confirmReturn: "Save",
    confirmRefund: (amount: string) => `Refund ${amount}`,
    isNoted: "Saved. No money goes back.",
    isRefunded: (amount: string, name: string) => `${amount} goes back to ${name}`,

    story: {
      ordered: (name: string) => `${name} ordered this.`,
      paid: (name: string, amount: string) => `${name} paid ${amount}.`,
      ready: "It was ready to be collected.",
      sent: "It was sent.",
      parcelSent: (number: number) => `Parcel ${number} was sent.`,
      parcelReported: {
        delivered: (number: number) => `Parcel ${number} was delivered.`,
        refused: (number: number) => `The buyer refused parcel ${number}.`,
        back: (number: number) => `Parcel ${number} came back.`,
        lost: (number: number) => `Parcel ${number} got lost.`,
      },
      parcelCancelled: (who: string, things: string) =>
        `${who} cancelled what didn't arrive, without money: ${things}.`,
      parcelCancelledWithMoney: (who: string, things: string, amount: string) =>
        `${who} cancelled what didn't arrive and asked for ${amount} to go back: ${things}.`,
      leftOut: (who: string, things: string) => `${who} left this out, without money: ${things}.`,
      leftOutWithMoney: (who: string, things: string, amount: string) =>
        `${who} left this out and asked for ${amount} to go back: ${things}.`,
      collected: "It was collected.",
      back: (who: string, things: string) => `${who} took this back, without money: ${things}.`,
      backWithMoney: (who: string, things: string, amount: string) =>
        `${who} took this back and asked for ${amount} to go back: ${things}.`,
      cancelled: "It was cancelled.",
    },
    colleague: "A colleague",
  },
  fr: {
    order: (number: string) => `Commande ${number}`,
    lists: {
      to_send: "À envoyer",
      to_collect: "À retirer",
      to_decide: "À décider",
      drafts: "Brouillons",
      unpaid: "Impayées",
      sent: "Envoyées",
      all: "Toutes",
    },
    none: {
      to_send: "Tout est envoyé",
      to_collect: "Personne n'a rien à retirer",
      to_decide: "Aucun colis ne vous attend",
      drafts: "Aucun brouillon de commande",
      unpaid: "Toutes les commandes sont payées",
      sent: "Rien n'est encore envoyé",
      all: "Aucune commande pour l'instant",
    },
    noOrders: "Aucune commande pour l'instant",
    noOrdersWhy: "Les nouvelles commandes s'affichent ici dès qu'elles sont payées.",
    search: "Numéro, nom, e-mail, téléphone",
    number: "Commande",
    when: "Quand",
    town: "Ville",
    printSlips: "Imprimer les bons",
    sendMany: (count: string) => `Envoyer ${count}`,
    sendManyTitle: (count: number, shown: string) =>
      count === 1 ? "Envoyer 1 commande" : `Envoyer ${shown} commandes`,
    sendManyWhy: "Scannez les numéros l'un après l'autre, ou collez une colonne entière.",
    sendManyEmails: (count: number, shown: string) =>
      count === 1 ? "L'acheteur reçoit un e-mail." : `${shown} acheteurs reçoivent un e-mail.`,
    trackingOf: (number: string) => `Numéro de suivi de la commande ${number}`,
    twice: "Ce numéro apparaît deux fois.",
    tooMany: (numbers: number, orders: number) =>
      `Il y a ${numbers} numéros pour ${orders} commande${orders === 1 ? "" : "s"}. Copiez seulement les numéros, sans leur titre.`,
    onlyNumbers: "Copiez seulement la colonne des numéros, sans son titre.",
    oneTooMany:
      "Vous avez scanné un numéro de plus qu'il n'y a de commandes. Vérifiez que chaque numéro est à la bonne commande.",
    goneTitle: "Quelqu'un a été plus rapide pour celles-ci",
    notNow: "Pas maintenant",
    sendWithoutTitle: (count: number, shown: string) =>
      count === 1
        ? "En envoyer une sans numéro de suivi ?"
        : `En envoyer ${shown} sans numéro de suivi ?`,
    sendWithoutWhy:
      "Leurs acheteurs ne peuvent pas suivre le colis. Vous pourrez ajouter le numéro plus tard.",
    areSent: (count: number, shown: string) =>
      count === 1 ? "1 commande est envoyée" : `${shown} commandes sont envoyées`,
    markDelivered: (count: string) => `Marquer comme livrées : ${count}`,
    areOthers: (count: number, shown: string) =>
      count === 1
        ? "1 commande est restée telle quelle : elle n'est pas en route."
        : `${shown} commandes sont restées telles quelles : elles ne sont pas en route.`,
    selectionChanged: "Les commandes ont changé. Vérifiez la liste et sélectionnez-les à nouveau.",
    areDelivered: (count: number, shown: string) =>
      count === 1 ? "1 commande est livrée" : `${shown} commandes sont livrées`,
    areTakenBack: (count: number, shown: string) =>
      count === 1 ? "1 commande attend de nouveau." : `${shown} commandes attendent de nouveau.`,
    notTakenBack: (count: number, shown: string) =>
      count === 1
        ? "Pour 1 commande, l'action n'a pas été annulée"
        : `Pour ${shown} commandes, l'action n'a pas été annulée`,

    withoutNumber: "Une commande sans numéro",
    status: {
      started: "Parti payer",
      unpaid: "Impayée",
      to_send: "À envoyer",
      to_collect: "À préparer",
      ready: "Prête à retirer",
      part_sent: "Envoyée en partie",
      sent: "Envoyée",
      not_delivered: "Non livrée",
      delivered: "Livrée",
      collected: "Retirée",
      cancelled: "Annulée",
    },
    missing: (count: number) => (count === 1 ? "1 manquant" : `${count} manquants`),
    placed: (when: string, name: string) => `${when}, ${name}`,
    before: "La commande précédente",
    after: "La commande suivante",
    printSlip: "Imprimer le bon",
    refund: "Rembourser…",

    send: "Envoyer",
    sendTitle: (count: number, isRest: boolean) =>
      isRest
        ? "Le reste à emballer et à envoyer"
        : count === 1
          ? "À emballer et à envoyer"
          : `${count} articles à emballer et à envoyer`,
    sendPart: "N'en envoyer qu'une partie…",
    restWaits: (count: number) =>
      count === 1
        ? "1 article reste ici pour plus tard."
        : `${count} articles restent ici pour plus tard.`,
    parcels: "Colis",
    parcel: (number: number) => `Colis ${number} :`,
    parcelActions: (number: number) => `Actions pour le colis ${number}`,
    tracking: "Numéro de suivi",
    trackingHint:
      "Scannez-le ou tapez-le. Un lien entier convient aussi. Laissez vide s'il n'y en a pas.",
    sendWhy: (name: string) => `${name} reçoit un e-mail : la commande est en route.`,
    wasFaster: (order: string, tracking: string) =>
      `Quelqu'un a modifié la commande ${order} entre-temps, vous ne l'avez donc pas envoyée.${tracking && ` Votre numéro ${tracking} n'est pas enregistré.`}`,
    missingWhy: (count: number) =>
      count === 1
        ? "Un de ces articles manque. Les acheteurs en ont payé plus qu'il n'y en a."
        : `${count} de ces articles manquent. Les acheteurs en ont payé plus qu'il n'y en a.`,
    getReady: "À préparer",
    ready: "Prête à retirer",
    readyWhy: (name: string) =>
      `${name} reçoit un e-mail qui dit où et quand venir chercher la commande.`,
    waitsForBuyer: (name: string) => `À remettre quand ${name} viendra`,
    toldReady: (when: string) => `L'e-mail est parti : ${when}`,
    notTold: "L'acheteur n'a pas reçu d'e-mail à ce sujet.",
    collected: "Retirée",
    alreadyCollected: "Elle est déjà retirée",

    held: "Paiement contesté",
    heldWhy:
      "Attendez que la banque règle le litige avant de réclamer le solde ou de remettre les articles.",
    kept: "Conservé",
    waitsForPayment: "En attente du paiement",
    waitsForPaymentWhy: "Attendez la confirmation avant de préparer le colis.",
    balanceDue: (amount) => `Reste à payer : ${amount}`,
    balanceSent:
      "L’acheteur peut régler le solde avec le lien reçu par e-mail. Attendez la confirmation avant de préparer le colis.",
    balanceDeclined:
      "La banque a refusé le paiement du solde. L’acheteur peut réessayer avec le même lien.",
    payBy: (day: string) => `À payer au plus tard le ${day}`,
    payByWhy: "Les articles sont gardés jusque-là. Ensuite, Pakshi annule la commande.",
    payByPacked: "Le dernier jour pour payer est passé",
    payByPackedWhy: "Demandez à l'acheteur, ou annulez la commande.",
    copyLink: "Copier le lien de paiement",
    left: (name: string) => `${name} est allé payer et n'a pas continué`,
    leftWhy: "Plus rien n'est gardé. Ceci disparaît 30 jours après la visite.",

    parcelIsBack: (number: number) => `Le colis ${number} est revenu`,
    parcelIsLost: (number: number) => `Le colis ${number} est perdu`,
    strandedWhy: "Personne ne renvoie ses articles avant votre décision.",
    parcelArrived: (number: number) => `Le colis ${number} est finalement arrivé`,
    arrivedAgain: "Ses articles étaient à renvoyer. C'est annulé : ne les emballez pas.",
    arrivedTwice: "Ses articles sont repartis entre-temps : l'acheteur les reçoit deux fois.",
    arrivedCancelled:
      "Ses articles étaient annulés : l'acheteur les a peut-être sans les avoir payés.",
    seen: "J'ai vu",
    lookWhy:
      "Regardez dedans et indiquez ce qui peut être vendu. D'ici là, personne ne peut l'acheter.",
    sayUnfit: "Indiquer ce qui peut être vendu…",
    sendAgain: "Renvoyer",
    waitsAgain: (order: string) => `La commande ${order} est de nouveau à envoyer`,
    cancelParcel: "Annuler ces articles…",
    cancelParcelTitle: "Annuler le contenu du colis",
    cancelParcelHelp: (things: string) =>
      `${things}. Ce qui peut être vendu retourne dans le stock.`,
    reports: {
      sent: "Il est encore en route",
      delivered: "Il a été livré",
      refused: "L'acheteur l'a refusé",
      back: "Il est revenu…",
      lost: "Il est perdu",
    },
    reportedAt: {
      delivered: (when: string) => `Livré : ${when}`,
      refused: (when: string) => `Refusé à la livraison : ${when}`,
      back: (when: string) => `Revenu : ${when}`,
      lost: (when: string) => `Perdu : ${when}`,
    },
    isReported: "Enregistré",
    unfit: (count: number) =>
      count === 1 ? "1 ne peut plus être vendu." : `${count} ne peuvent plus être vendus.`,
    correctUnfit: "Corriger ce qui peut être vendu…",
    unfitHelp: "Combien ne pouvez-vous plus vendre ? Laissez 0 si tout est en bon état.",
    decided: {
      again: "Ses articles sont à renvoyer, ou l'ont été.",
      cancelled: "Ses articles sont annulés.",
    },
    isGoneMeanwhile: (order: string) =>
      `Quelqu'un d'autre a terminé la commande ${order} pendant qu'elle était ouverte chez vous. Rien de votre part n'a été envoyé.`,

    whereIsIt: "Où est-elle ?",
    sentAt: (when: string) => `Envoyé : ${when}`,
    collectedAt: (when: string) => `Retirée : ${when}`,
    told: "L'acheteur a reçu l'e-mail.",
    isTold: "L'acheteur reçoit un e-mail dans un instant.",
    wasNotTold: "L'acheteur n'a pas reçu d'e-mail à ce sujet.",
    follow: "Suivre le colis",
    copyTracking: "Copier le numéro de suivi",
    noTracking: "Elle n'a pas de numéro de suivi.",
    correct: "Corriger le numéro…",
    add: "Ajouter un numéro…",
    correctTitle: "Numéro de suivi",
    tellAgain: (name: string) => `Renvoyer l'e-mail à ${name}`,
    tellAgainHint: "Il contiendra ce numéro.",

    isSent: (number: string) => `La commande ${number} est envoyée`,
    isReady: (number: string) => `La commande ${number} est prête à retirer`,
    isCollected: (number: string) => `La commande ${number} est retirée`,
    takeBack: "Annuler l'action",
    isTakenBack: (number: string) =>
      `La commande ${number} attend de nouveau. L'acheteur ne reçoit pas d'e-mail.`,
    not: {
      ready: "Finalement, elle n'est pas prête",
      sent: "Finalement, elle n'est pas envoyée",
      collected: "Finalement, elle n'est pas retirée",
    },

    items: "Articles",
    wish: (note: string) => `Souhait de l'acheteur : ${note}`,
    sentOf: (sent: number, waits: number) => `Envoyés : ${sent}, à envoyer : ${waits}`,
    isGone: "Déjà envoyé",
    didNotArrive: (count: number) => (count === 1 ? "1 non livré" : `${count} non livrés`),
    wasLeftOut: (count: number) => (count === 1 ? "1 retiré" : `${count} retirés`),
    cameBack: (count: number) => (count === 1 ? "1 revenu" : `${count} revenus`),
    waitsUntil: (day: string) => `En attente jusqu’au ${day}`,
    itemsMissing: (count: number) => (count === 1 ? "1 manquant" : `${count} manquants`),
    code: (code: string) => `Réduction ${code}`,
    delivery: "Livraison",
    free: "Gratuit",
    nothingToPrint: "Personne n'a payé ces commandes : elles n'ont pas de bon.",
    total: "Total",
    tax: "Taxe dans le total",
    refunded: "Remboursé",
    goesBack: "Remboursement en cours",

    cash: "Paiement à la livraison",
    cashIsDue: (amount: string) => `Encore ${amount} à payer à la livraison`,
    cashIsThere: "Les livreurs ont tout rapporté.",
    toCollect: (amount: string) => `Le livreur demande ${amount} à la livraison.`,
    collectsCash: (amount: string) => `À encaisser à la livraison : ${amount}`,
    broughtCash: (amount: string) => `Payé à la livraison : ${amount}`,
    deliverTo: "Livrer à",
    collects: "L'acheteur vient la chercher",
    copyAddress: "Copier l'adresse",
    buyer: "Acheteur",
    erasedBuyer: "Acheteur supprimé",
    erased: "Cette personne a été supprimée, avec son nom et son adresse.",
    allOf: (name: string) => `Toutes les commandes ${de(name)}`,
    payment: "Paiement",
    seePayment: "Voir le paiement",
    state: "État",
    invoices: "Factures",

    changeAddress: "Modifier l'adresse…",
    changeBuyer: "Modifier le nom ou l'e-mail…",
    changeTitle: "Modifier l'adresse",
    changeBuyerTitle: "Modifier le nom ou l'e-mail",
    changeHelp: "Les e-mails sur cette commande partent à l'adresse e-mail indiquée ici.",
    countryStays: (country: string) =>
      `Destination : ${country}. L'acheteur a payé la livraison pour ce pays.`,
    save: "Enregistrer",
    saved: "Enregistré",
    fields: { name: "Nom", email: "E-mail", phone: "Téléphone", address: "Adresse" },

    newLink: "Envoyer un nouveau lien…",
    newLinkTitle: "Envoyer un nouveau lien à l'acheteur ?",
    newLinkWhy: (name: string) =>
      `${name} reçoit un e-mail avec un nouveau lien vers cette commande. Le lien des e-mails précédents ne fonctionne plus, pour quiconque l'a.`,
    newLinkSend: "Envoyer un nouveau lien",
    newLinkSent: "Le nouveau lien est en route",

    cancel: "Annuler la commande…",
    cancelTitle: (number: string) => `Annuler la commande ${number} ?`,
    cancelConfirm: "Annuler la commande",
    refundAndCancel: "Rembourser et annuler",
    cancelRestocks: "Tous les articles retournent en stock.",
    cancelRestocksRest: "Ce qui n'est pas envoyé retourne en stock.",
    cancelSent:
      "Ce qui est envoyé n'est pas en stock. Quand le colis reviendra, indiquez-le près du colis.",
    cancelCash: "Personne n'a encore rien payé : aucun argent n'est remboursé.",
    cancelUnpaid:
      "Personne ne peut plus la payer. L'argent qui arrive encore repart automatiquement.",
    isCancelled: (number: string) => `La commande ${number} est annulée`,

    return: "Retour…",
    leaveOut: "Retirer un article…",
    returnTitle: "Retour",
    leaveOutTitle: "Retirer un article",
    returnHelp: "Pour ce qui est revenu, ou s'est perdu en route.",
    leaveOutHelp:
      "Pour ce que vous ne pouvez finalement pas envoyer. Le reste de la commande attend toujours.",
    howMany: (most: number) => `sur ${most}`,
    nothing: "Choisissez au moins un article.",
    restock: "Remettre en stock",
    restockHint: "Ne cochez pas pour un article cassé ou perdu.",
    money: "Argent",
    withRefund: "Rembourser",
    noRefund: "Ne pas rembourser",
    amount: "Montant",
    amountHint: (most: string) =>
      `Ce que l'acheteur a payé pour ces articles, sans la livraison. Au plus ${most}.`,
    noMoney: "Aucun argent n'est rendu.",
    rather: "Il ne resterait rien à envoyer : annulez plutôt la commande.",
    confirmReturn: "Enregistrer",
    confirmRefund: (amount: string) => `Rembourser ${amount}`,
    isNoted: "Enregistré. Aucun argent n'est rendu.",
    isRefunded: (amount: string, name: string) => `${amount} : remboursement à ${name}`,

    story: {
      ordered: (name: string) => `${name} a passé cette commande.`,
      paid: (name: string, amount: string) => `${name} a payé ${amount}.`,
      ready: "Elle était prête à retirer.",
      sent: "Elle a été envoyée.",
      parcelSent: (number: number) => `Le colis ${number} a été envoyé.`,
      parcelReported: {
        delivered: (number: number) => `Le colis ${number} a été livré.`,
        refused: (number: number) => `L'acheteur a refusé le colis ${number}.`,
        back: (number: number) => `Le colis ${number} est revenu.`,
        lost: (number: number) => `Le colis ${number} a été perdu.`,
      },
      parcelCancelled: (who: string, things: string) =>
        `${who} a annulé ce qui n'est pas arrivé, sans argent : ${things}.`,
      parcelCancelledWithMoney: (who: string, things: string, amount: string) =>
        `${who} a annulé ce qui n'est pas arrivé et demandé un remboursement de ${amount} : ${things}.`,
      leftOut: (who: string, things: string) => `${who} a retiré ceci, sans argent : ${things}.`,
      leftOutWithMoney: (who: string, things: string, amount: string) =>
        `${who} a retiré ceci et demandé un remboursement de ${amount} : ${things}.`,
      collected: "Elle a été retirée.",
      back: (who: string, things: string) => `${who} a repris ceci, sans argent : ${things}.`,
      backWithMoney: (who: string, things: string, amount: string) =>
        `${who} a repris ceci et demandé un remboursement de ${amount} : ${things}.`,
      cancelled: "Elle a été annulée.",
    },
    colleague: "Un collègue",
  },
});
