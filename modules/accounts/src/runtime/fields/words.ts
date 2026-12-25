import type { Reason } from "@repo/fields";
import type { TextLanguage } from "@repo/pages";

/** Tells visitors what is wrong, next to the input. */
export function wordsFor(reason: Reason, language: TextLanguage): string {
  const say = (en: string, fr: string) => ({ en, fr })[language];
  switch (reason.is) {
    case "required":
      return say("Please fill this in.", "Remplissez ce champ.");
    case "another kind":
      return wordsForKind(reason.field.kind, say);
    case "too long":
      return say(
        `Use ${reason.most} characters at most.`,
        `Utilisez ${reason.most} caractères au plus.`,
      );
    case "badly written":
      return {
        email: say(
          "Write an email address, such as asha@example.com.",
          "Écrivez une adresse e-mail, comme asha@example.com.",
        ),
        url: say(
          "Write a web address, such as https://example.com.",
          "Écrivez une adresse web, comme https://example.com.",
        ),
        phone: say("Write a phone number.", "Écrivez un numéro de téléphone."),
      }[reason.format];
    case "too precise":
      return reason.decimals
        ? say(
            `Use ${reason.decimals} decimals at most.`,
            `Utilisez ${reason.decimals} décimales au plus.`,
          )
        : say("Write a whole number.", "Écrivez un nombre entier.");
    case "too small":
      return say(`This can't be below ${reason.least}.`, `Le minimum est ${reason.least}.`);
    case "too large":
      return say(`This can't be above ${reason.most}.`, `Le maximum est ${reason.most}.`);
    case "no option":
      return say("Choose one of the options.", "Choisissez une des options.");
    case "refused file":
      return say(
        "This file can't be used. Try another one.",
        "Ce fichier ne convient pas. Essayez-en un autre.",
      );
    default:
      return say("This can't be used here.", "Cette valeur ne convient pas.");
  }
}

function wordsForKind(kind: string, say: (en: string, fr: string) => string) {
  switch (kind) {
    case "number":
    case "money":
      return say("Write a number.", "Écrivez un nombre.");
    case "date":
      return say("Choose a date.", "Choisissez une date.");
    case "datetime":
      return say(
        "Choose another time. The clocks skip this one.",
        "Choisissez une autre heure. Celle-ci n'existe pas au changement d'heure.",
      );
    default:
      return say("This can't be used here.", "Cette valeur ne convient pas.");
  }
}
