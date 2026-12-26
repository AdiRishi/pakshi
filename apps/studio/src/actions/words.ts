import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    done: (action: string) => `Done: ${action}`,
    required: "Please fill this in.",
    cancel: "Cancel",
  },
  fr: {
    done: (action) => `Fait : ${action}`,
    required: "Remplissez ce champ.",
    cancel: "Annuler",
  },
});
