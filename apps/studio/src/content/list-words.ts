import { inLanguages } from "../i18n/words.ts";
import { words as ofLists } from "../lists/words.ts";

/** French writes a language with a small letter inside a sentence. */
export const inside = (language: string) => language.charAt(0).toLowerCase() + language.slice(1);

export const words = inLanguages({
  en: {
    ...ofLists.en,
    drafts: "Drafts",
    draftsDone: "No drafts",
    draftsDoneWhy: "Everything here is on your website.",
    changed: "Changed",
    changedDone: "No changes that wait",
    changedDoneWhy: "Visitors see everything as it is here.",
    planned: "Planned",
    plannedDone: "Nothing is planned",
    plannedDoneWhy: "Open an entry and choose “Plan” to publish it later.",
    missingIn: (language: string) => `Missing in ${language}`,
    missingDone: (language: string) => `Nothing is missing in ${language}`,
    missingDoneWhy: "Everything on your website is there in this language too.",

    new: "New entry",
    none: "Nothing here yet",
    noneWhy: "Write the first one. Nobody sees it until you publish it.",
    isBack: "It's back, as a draft",
    comesBack: "It comes back as a draft.",

    state: "State",
    isDraft: "Draft",
    isOnline: "Online",
    isChanged: "Online, with changes",
    isPlanned: (moment: string) => `Planned: ${moment}`,
    isStopped: "Couldn't go online",
    languages: "Languages",
    inAll: "All",
    lacks: (languages: readonly string[]) =>
      `Not in ${new Intl.ListFormat("en").format(languages)}`,
    lastChange: "Last change",
    lastChangeBy: (moment: string, name: string) => `${moment}, ${name}`,
  },
  fr: {
    ...ofLists.fr,
    drafts: "Brouillons",
    draftsDone: "Aucun brouillon",
    draftsDoneWhy: "Tout ce qui est ici est sur votre site.",
    changed: "Modifiés",
    changedDone: "Aucune modification en attente",
    changedDoneWhy: "Les visiteurs voient tout comme ici.",
    planned: "Prévus",
    plannedDone: "Rien n'est prévu",
    plannedDoneWhy: "Ouvrez une page et choisissez « Programmer » pour la publier plus tard.",
    missingIn: (language) => `Manque en ${inside(language)}`,
    missingDone: (language) => `Rien ne manque en ${inside(language)}`,
    missingDoneWhy: "Tout ce qui est sur votre site existe aussi dans cette langue.",

    new: "Ajouter",
    none: "Encore rien ici",
    noneWhy: "Écrivez le premier. Personne ne le voit avant que vous le publiiez.",
    isBack: "C'est de retour, en brouillon",
    comesBack: "Il revient en brouillon.",

    state: "État",
    isDraft: "Brouillon",
    isOnline: "En ligne",
    isChanged: "En ligne, avec des modifications",
    isPlanned: (moment) => `Prévu : ${moment}`,
    isStopped: "Mise en ligne impossible",
    languages: "Langues",
    inAll: "Toutes",
    lacks: (languages) => `Pas en ${new Intl.ListFormat("fr").format(languages.map(inside))}`,
    lastChange: "Dernière modification",
    lastChangeBy: (moment, name) => `${moment}, ${name}`,
  },
});
