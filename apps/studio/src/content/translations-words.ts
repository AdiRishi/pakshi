import { inLanguages } from "../i18n/words.ts";
import { inside } from "./list-words.ts";

export const words = inLanguages({
  en: {
    languages: "Languages",
    why: (language: string) =>
      `What visitors see in another language and not in ${language}. Open one to translate it beside the original.`,
    pages: "Pages",
    onlineIn: (languages: readonly string[]) =>
      `Online in ${new Intl.ListFormat("en").format(languages)}`,
    notOnline: "Not online",
    isPartly: "Partly translated",
    scheduled: "Scheduled",
    isPlanned: (moment: string) => `Goes online ${moment}`,
    isAsked: "Waits for a review",
    showAll: (shown: string) => `Show all ${shown}`,
    isDone: (language: string) => `Nothing is missing in ${language}`,
    isDoneWhy: "Everything on your website is there in this language too.",
    settings: "Languages of the website",
  },
  fr: {
    languages: "Langues",
    why: (language) =>
      `Ce que les visiteurs voient dans une autre langue et pas en ${inside(language)}. Ouvrez une page pour la traduire à côté de l'original.`,
    pages: "Pages",
    onlineIn: (languages) =>
      `En ligne en ${new Intl.ListFormat("fr").format(languages.map(inside))}`,
    notOnline: "Pas en ligne",
    isPartly: "Traduit en partie",
    scheduled: "Prévu",
    isPlanned: (moment) => `Mise en ligne : ${moment}`,
    isAsked: "Attend une relecture",
    showAll: (shown) => `Afficher les ${shown}`,
    isDone: (language) => `Rien ne manque en ${inside(language)}`,
    isDoneWhy: "Tout ce qui est sur votre site existe aussi dans cette langue.",
    settings: "Langues du site",
  },
});
