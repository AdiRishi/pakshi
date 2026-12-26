import { inLanguages } from "../../i18n/words.ts";

export const words = inLanguages({
  en: {
    howMany: "How many are there?",
    low: (count: number) =>
      count === 0
        ? "Sold out."
        : count === 1
          ? "Only one left to sell."
          : `Only ${count} left to sell.`,
    uncounted: "Not counted yet, so nobody can buy it.",
    held: (count: number) =>
      count === 1
        ? "Somebody is paying for one of these now."
        : `${count} of these are being paid for now.`,
    was: "It was",
    endless: "Never runs out",
    makeEndless: "It never runs out",
    allEndless: "None of these ever runs out",
    count: "Count it",
    more: (name: string) => `More about ${name}`,
    saved: (count: number) => (count === 1 ? "One number is saved" : `${count} numbers are saved`),
    missing: (count: number) =>
      count === 1
        ? "Buyers have paid for one more than there is."
        : `Buyers have paid for ${count} more than there are.`,
    promised: (count: number) =>
      count === 1
        ? "One of these is sold and not sent yet."
        : `${count} of these are sold and not sent yet.`,
    history: "History",
    again: "The stock changed while you counted. Check the new number and count again.",
  },
  fr: {
    howMany: "Combien y en a-t-il ?",
    low: (count) =>
      count === 0
        ? "Épuisé."
        : count <= 1
          ? "Il ne reste qu'un exemplaire à vendre."
          : `Il ne reste que ${count} exemplaires à vendre.`,
    uncounted: "Pas encore compté, personne ne peut donc l'acheter.",
    held: (count) =>
      count <= 1 ? "Quelqu'un est en train d'en payer un." : `${count} sont en train d'être payés.`,
    was: "Avant",
    endless: "Toujours disponible",
    makeEndless: "Toujours disponible",
    allEndless: "Tous sont toujours disponibles",
    count: "Compter",
    more: (name) => `Plus sur ${name}`,
    saved: (count) =>
      count <= 1 ? "Un nombre est enregistré" : `${count} nombres sont enregistrés`,
    missing: (count) =>
      count <= 1
        ? "Les acheteurs en ont payé un de plus qu'il n'y en a."
        : `Les acheteurs en ont payé ${count} de plus qu'il n'y en a.`,
    promised: (count) =>
      count <= 1
        ? "Un de ceux-ci est vendu et pas encore envoyé."
        : `${count} de ceux-ci sont vendus et pas encore envoyés.`,
    history: "Historique",
    again: "Le stock a changé pendant le comptage. Vérifiez le nouveau nombre et recomptez.",
  },
});
