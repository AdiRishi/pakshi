import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    busy: "Your earlier try is still on its way. Wait for its answer, then look again.",
    savedEarlier: "Your earlier try was saved after all. Close this to see how it stands now.",
    unsure:
      "An earlier try got no answer, so it may be saved already or still arrive. Check what is there now before you go on.",
  },
  fr: {
    busy: "Votre essai précédent est encore en cours. Attendez sa réponse, puis vérifiez à nouveau.",
    savedEarlier: "Votre essai précédent a bien été enregistré. Fermez pour voir l'état actuel.",
    unsure:
      "Un essai précédent est resté sans réponse. Il est peut-être déjà enregistré ou peut encore l'être. Vérifiez l'état actuel avant de continuer.",
  },
});
