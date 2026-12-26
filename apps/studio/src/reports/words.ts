import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    again: "Work it out again",
    none: "Nothing to report",
    noneHelp: "Nobody fits this report at the moment.",
    cut: (count: number) => `There are more. This shows the first ${count.toLocaleString("en")}.`,
    rows: (count: number) => `${count.toLocaleString("en")} ${count === 1 ? "row" : "rows"}`,
  },
  fr: {
    again: "Recalculer",
    none: "Rien à signaler",
    noneHelp: "Personne ne correspond à ce rapport pour le moment.",
    cut: (count) => `Il y en a d'autres. Voici les ${count.toLocaleString("fr")} premiers.`,
    rows: (count) => `${count.toLocaleString("fr")} ${count < 2 ? "ligne" : "lignes"}`,
  },
});
