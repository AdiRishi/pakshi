import { inLanguages } from "../../i18n/words.ts";

export const progressWords = inLanguages({
  en: {
    hold: "On hold",
    held: "Payment in dispute",
    heldWhy: "Do not collect the balance or release the goods until the bank resolves the dispute.",
    pause: "Wait for release before handing over any more items.",
  },
  fr: {
    hold: "En attente",
    held: "Paiement contesté",
    heldWhy:
      "Attendez que la banque règle le litige avant de réclamer le solde ou de remettre les articles.",
    pause: "Attendez l’autorisation avant de remettre d’autres articles.",
  },
});
