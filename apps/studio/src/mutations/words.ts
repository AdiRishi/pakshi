import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    busy: "Your earlier try is still on its way. Wait for its answer, then look again.",
    savedEarlier: "Your earlier try was saved after all. Close this to see how it stands now.",
    unsure:
      "Studio can't tell whether your earlier try was saved. Check what is there now before you go on.",
  },
  fr: {
    busy: "Votre essai précédent est encore en cours. Attendez sa réponse, puis vérifiez à nouveau.",
    savedEarlier: "Votre essai précédent a bien été enregistré. Fermez pour voir l'état actuel.",
    unsure:
      "Studio ne peut pas savoir si votre essai précédent a été enregistré. Vérifiez l'état actuel avant de continuer.",
  },
});
