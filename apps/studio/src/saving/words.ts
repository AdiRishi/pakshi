import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    clashTitle: "The saved version changed",
    clashHelp: "Choose which value to keep for each field. Your other edits are still here.",
    yours: "Your edit",
    theirs: (name: string | null) => (name ? `Saved by ${name}` : "Saved value"),
    keepYours: "Keep my edit",
    useTheirs: "Use saved value",
  },
  fr: {
    clashTitle: "La version enregistrée a changé",
    clashHelp:
      "Choisissez la valeur à garder pour chaque champ. Vos autres modifications sont conservées.",
    yours: "Votre modification",
    theirs: (name) => (name ? `Enregistrée par ${name}` : "Valeur enregistrée"),
    keepYours: "Garder ma modification",
    useTheirs: "Utiliser la valeur enregistrée",
  },
});
