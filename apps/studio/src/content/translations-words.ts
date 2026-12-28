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
    changed: "Changes to publish",
    changedWhy: "Visitors still read the earlier text in this language.",
    changedBy: (moment: string, name: string) => `Changed ${moment} by ${name}`,
    lacks: (count: number) => (count === 1 ? "1 thing missing" : `${count} things missing`),
    isReady: "Ready to publish",
    isPartly: "Partly translated",
    scheduled: "Scheduled",
    isPlannedOld: (moment: string) => `The earlier text goes online ${moment}`,
    isPlanned: (moment: string) => `Goes online ${moment}`,
    isAsked: "Waits for a review",
    showAll: (shown: string) => `Show all ${shown}`,
    showAllIn: (shown: string, list: string) => `Show all ${shown} in ${list}`,
    isDone: (language: string) => `Nothing is missing in ${language}`,
    isDoneWhy: "Everything on your website is there in this language too.",
  },
  fr: {
    languages: "Langues",
    why: (language) =>
      `Ce que les visiteurs voient dans une autre langue et pas en ${inside(language)}. Ouvrez une page pour la traduire à côté de l'original.`,
    pages: "Pages",
    onlineIn: (languages) =>
      `En ligne en ${new Intl.ListFormat("fr").format(languages.map(inside))}`,
    changed: "Modifications à publier",
    changedWhy: "Les visiteurs lisent encore le texte précédent dans cette langue.",
    changedBy: (moment, name) => `Modifié ${moment} par ${name}`,
    lacks: (count) => (count === 1 ? "Il manque 1 chose" : `Il manque ${count} choses`),
    isReady: "Prêt à publier",
    isPartly: "Traduit en partie",
    scheduled: "Prévu",
    isPlannedOld: (moment) => `Mise en ligne du texte précédent : ${moment}`,
    isPlanned: (moment) => `Mise en ligne : ${moment}`,
    isAsked: "Attend une relecture",
    showAll: (shown) => `Afficher les ${shown}`,
    showAllIn: (shown, list) => `Afficher les ${shown} dans ${list}`,
    isDone: (language) => `Rien ne manque en ${inside(language)}`,
    isDoneWhy: "Tout ce qui est sur votre site existe aussi dans cette langue.",
  },
});
