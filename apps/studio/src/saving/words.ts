import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    colleague: "A colleague",
    clashTitle: (name: string) => `${name} changed this at the same time`,
    clashHelp: "Choose what to keep. Everything else has been kept from both of you.",
    yours: "Yours",
    theirs: (name: string) => `From ${name}`,
    keepYours: "Keep mine",
    useTheirs: "Take this one",
  },
  fr: {
    colleague: "Un collègue",
    clashTitle: (name) => `${name} a modifié ceci en même temps`,
    clashHelp: "Choisissez ce qu'il faut garder. Tout le reste a été gardé de part et d'autre.",
    yours: "Votre version",
    theirs: (name) => `Version de ${name}`,
    keepYours: "Garder la mienne",
    useTheirs: "Prendre celle-ci",
  },
});
