import { inLanguages } from "../../i18n/words.ts";

export const words = inLanguages({
  en: {
    address: "Postal address",
    addressHint: "The legal name of the business and its address. A post office box is fine too.",
    promise: "What people say yes to",
    promiseWhy:
      "This stands beside the box that people tick. Say what you send and how often. Whoever says yes keeps the words that they saw, so a change counts from the next person on.",
    inLanguage: (language: string) => `In ${language}`,
    noPromise: "Write what people say yes to.",
    done: "Saved",
    download: "Download who said yes",
    connection: (title: string) => `Letters, through ${title}`,
    states: { ready: "Connected", missing: "Not connected yet", waiting: "Waiting for approval" },
    ready: (from: string) => `Letters come from ${from}.`,
    missing: (title: string) =>
      `Your letters need an account of your own at ${title}. Cloudflare sends your receipts and codes, and doesn't allow letters to many people. Pakshi needs this:`,
    token: "The server API token, from “API Tokens” in your server there",
    missingNext:
      "Give it to whoever looks after your website, by phone or with a password manager. Don't send it by email.",
    waiting: (title: string) =>
      `${title} looks at each new account before it sends to everybody. In the same message, ask them to let you manage unsubscribes yourself. Until then, letters reach only addresses of your own domain.`,
  },
  fr: {
    address: "Adresse postale",
    addressHint: "Le nom légal de l'entreprise et son adresse. Une boîte postale convient aussi.",
    promise: "À quoi les personnes disent oui",
    promiseWhy:
      "Ce texte est à côté de la case à cocher. Dites ce que vous envoyez et à quel rythme. Chaque oui garde les mots de ce moment-là : une modification compte à partir de la personne suivante.",
    inLanguage: (language) => `En ${language}`,
    noPromise: "Écrivez à quoi les personnes disent oui.",
    done: "Enregistré",
    download: "Télécharger qui a dit oui",
    connection: (title) => `Lettres, par ${title}`,
    states: {
      ready: "Connecté",
      missing: "Pas encore connecté",
      waiting: "En attente d'approbation",
    },
    ready: (from) => `Les lettres viennent de ${from}.`,
    missing: (title) =>
      `Vos lettres ont besoin de votre propre compte chez ${title}. Cloudflare envoie vos reçus et vos codes, et n'autorise pas les lettres à beaucoup de personnes. Pakshi a besoin de ceci :`,
    token: "Le jeton d'API du serveur, sous « API Tokens » dans votre serveur là-bas",
    missingNext:
      "Donnez-le à la personne qui s'occupe de votre site, par téléphone ou avec un gestionnaire de mots de passe. Ne l'envoyez pas par e-mail.",
    waiting: (title) =>
      `${title} examine chaque nouveau compte avant d'envoyer à tout le monde. Dans le même message, demandez à gérer vous-même les désinscriptions. D'ici là, les lettres n'arrivent qu'aux adresses de votre propre domaine.`,
  },
});
