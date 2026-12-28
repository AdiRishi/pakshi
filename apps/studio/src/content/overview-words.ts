import { inLanguages } from "../i18n/words.ts";
import { inside } from "./list-words.ts";

export const words = inLanguages({
  en: {
    waiting: "Not online yet",
    waitingWhy: "Drafts, changes and plans that visitors don't see.",
    noneWaiting: "Visitors see everything as it is here.",
    pages: "Pages",
    lists: "Lists",
    neverSaved: "Nobody has written this yet",
    changed: (moment: string, name: string) => `Changed ${moment} by ${name}`,
    online: (count: string) => `${count} online`,
    drafts: (count: number, shown: string) => `${shown} ${count === 1 ? "draft" : "drafts"}`,
    changes: (shown: string) => `${shown} changed`,
    review: (shown: string) => `${shown} for review`,
    scheduled: (shown: string) => `${shown} scheduled`,
    nothing: "Nothing here yet",
    languages: (languages: readonly string[]) => new Intl.ListFormat("en").format(languages),
  },
  fr: {
    waiting: "Pas encore en ligne",
    waitingWhy:
      "Les brouillons, modifications et mises en ligne prévues que les visiteurs ne voient pas.",
    noneWaiting: "Les visiteurs voient tout comme ici.",
    pages: "Pages",
    lists: "Listes",
    neverSaved: "Personne ne l'a encore écrite",
    changed: (moment, name) => `Modifié ${moment} par ${name}`,
    online: (count) => `${count} en ligne`,
    drafts: (count, shown) => `${shown} ${count === 1 ? "brouillon" : "brouillons"}`,
    changes: (shown) => `${shown} avec des modifications`,
    review: (shown) => `${shown} à relire`,
    scheduled: (shown) => `${shown} prévus`,
    nothing: "Encore rien ici",
    languages: (languages) => new Intl.ListFormat("fr").format(languages.map(inside)),
  },
});
