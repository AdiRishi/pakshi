import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    blocked: "Needs attention",
    moreFor: (title: string) => `More for “${title}”`,

    waiting: "Waiting for you",
    calm: "Nothing is waiting for you",
    calmWhy: "Whatever needs you shows up here.",
    oldest: (moment: string) => `The oldest one came ${moment}.`,
    newest: (moment: string) => `The newest one came ${moment}.`,
    see: "View details",

    tryAgain: "Try again",
    triesAgain: "Pakshi tries it again now",
    number: (id: string) => `Its number for whoever looks after your site: ${id}`,
    dismiss: "Dismiss",
    dismissTitle: (title: string) => `Dismiss “${title}”?`,
    dismissWhy: "It goes off this page, and nobody tries it again.",
    dismissed: "It's off your list",

    tileFails: "This number can't be worked out right now.",

    asked: "You asked for a review",
    askedAt: (moment: string) => `You asked ${moment}.`,
    next: "Goes online next",
    lately: "Lately",

    runningOut: "Running out",
    allStock: "Count stock",
    left: (count: string) => `${count} left`,
    soldOut: "Sold out",

    today: "Sales today",
    yesterday: "Sales yesterday",
    week: "Sales for the 7 days ending yesterday",
    refunded: "Refunds of those sales",
    orders: (count: number, written: string) => `${written} ${count === 1 ? "order" : "orders"}`,
    thanWeekday: (weekday: string) => `than the ${weekday} before`,
    thanWeek: "than in the 7 days before",

    untilOpen: "Until you can sell",
    untilOpenWhy: "Do these in any order.",
    done: "Done",
    toDo: "To do",
    products: "Add your products",
    productsWhy: "A product counts when it is online.",
    delivery: "Say how orders reach your buyers",
    deliveryWhy: "And what that costs.",
    payments: "Say how people pay",
    paymentsWhy: "The money goes to your own account.",

    begin: "Where to begin",
    beginWhy: "What waits for you will show up on this page. Until then, have a look around.",
    nothingHere: "There's nothing here for your role yet",
    nothingHereWhy: "Ask an owner of the site what you should see.",
  },
  fr: {
    blocked: "À vérifier",
    moreFor: (title) => `Plus pour « ${title} »`,

    waiting: "Ce qui vous attend",
    calm: "Rien ne vous attend",
    calmWhy: "Ce qui a besoin de vous s'affiche ici.",
    oldest: (moment) => `Depuis le plus longtemps : ${moment}.`,
    newest: (moment) => `Dernier arrivé : ${moment}.`,
    see: "Voir les détails",

    tryAgain: "Réessayer",
    triesAgain: "Pakshi réessaie maintenant",
    number: (id) => `Son numéro, pour la personne qui s'occupe de votre site : ${id}`,
    dismiss: "Ignorer",
    dismissTitle: (title) => `Ignorer « ${title} » ?`,
    dismissWhy: "Cela disparaît de cette page, et personne ne réessaie.",
    dismissed: "C'est retiré de votre liste",

    tileFails: "Ce chiffre ne peut pas être calculé pour le moment.",

    asked: "Vous avez demandé une relecture",
    askedAt: (moment) => `Demandé ${moment}.`,
    next: "Bientôt en ligne",
    lately: "Récemment",

    runningOut: "Bientôt épuisé",
    allStock: "Compter le stock",
    left: (count) => `Reste ${count}`,
    soldOut: "Épuisé",

    today: "Ventes d'aujourd'hui",
    yesterday: "Ventes d'hier",
    week: "Ventes des 7 jours jusqu'à hier inclus",
    refunded: "Remboursements de ces ventes",
    orders: (count, written) => `${written} ${count < 2 ? "commande" : "commandes"}`,
    thanWeekday: (weekday) => `que le ${weekday} d'avant`,
    thanWeek: "que les 7 jours d'avant",

    untilOpen: "Avant de pouvoir vendre",
    untilOpenWhy: "Dans l'ordre que vous voulez.",
    done: "Fait",
    toDo: "À faire",
    products: "Ajouter vos articles",
    productsWhy: "Un article compte quand il est en ligne.",
    delivery: "Indiquer comment les commandes arrivent chez vos acheteurs",
    deliveryWhy: "Et ce que cela coûte.",
    payments: "Indiquer comment on paie",
    paymentsWhy: "L'argent va sur votre propre compte.",

    begin: "Par où commencer",
    beginWhy: "Ce qui vous attend s'affichera sur cette page. En attendant, faites un tour.",
    nothingHere: "Il n'y a encore rien ici pour votre rôle",
    nothingHereWhy: "Demandez à un propriétaire du site ce que vous devriez voir.",
  },
});
