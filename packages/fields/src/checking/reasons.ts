import type { FieldDefinition } from "@repo/definition";
import type { Words } from "@repo/module/runtime";

import { describeValue } from "../stored/scalars.ts";

/** What is wrong with a value. It becomes a sentence for each kind of reader. */
export type Reason =
  | { readonly is: "required" }
  /** Somebody made room for a picture in a text, and never chose one. */
  | { readonly is: "no picture" }
  | { readonly is: "too long"; readonly most: number; readonly has: number }
  | { readonly is: "badly written"; readonly format: "email" | "phone" | "url" }
  | { readonly is: "too precise"; readonly decimals: number }
  | { readonly is: "too small"; readonly least: number }
  | { readonly is: "too large"; readonly most: number }
  | { readonly is: "no option"; readonly chosen: string; readonly options: readonly string[] }
  | { readonly is: "too few"; readonly least: number; readonly has: number }
  | { readonly is: "too many"; readonly most: number; readonly has: number }
  | { readonly is: "another kind"; readonly field: FieldDefinition }
  | { readonly is: "file gone" }
  /** `why` is a whole sentence, such as "This image is damaged." */
  | { readonly is: "refused file"; readonly why: Words; readonly fix: string | undefined }
  /** Something that only the site's code can cause. */
  | { readonly is: "other"; readonly what: string };

/** For whoever wrote the code. It follows the name of the field. */
export function forDeveloper(reason: Reason): string {
  switch (reason.is) {
    case "required":
      return "is required.";
    case "no picture":
      return "needs a picture.";
    case "too long":
      return `can have ${reason.most} characters, and has ${reason.has}.`;
    case "badly written":
      return `needs ${{ email: "an email address", phone: "a phone number", url: "a web address, as in https://example.com" }[reason.format]}.`;
    case "too precise":
      return reason.decimals ? `can have ${reason.decimals} decimals.` : "needs a whole number.";
    case "too small":
      return `can't be below ${reason.least}.`;
    case "too large":
      return `can't be above ${reason.most}.`;
    case "no option":
      return `can't be "${reason.chosen}". Choose from ${reason.options.join(", ")}.`;
    case "too few":
      return `needs at least ${reason.least}, and has ${reason.has || "none"}.`;
    case "too many":
      return `has room for ${reason.most}, and has ${reason.has}.`;
    case "another kind":
      return `needs ${describeValue(reason.field)}.`;
    case "file gone":
      return "needs a file that is still there. Upload it again.";
    case "refused file":
      return `was refused. ${reason.why.en}${reason.fix === undefined ? "" : ` ${reason.fix}`}`;
    case "other":
      return reason.what;
  }
}

/** For whoever filled it in, beside the input: visitors, people with an account, and staff. */
export function wordsFor(reason: Reason): Words {
  switch (reason.is) {
    case "required":
      return { en: "Please fill this in.", fr: "Remplissez ce champ." };
    case "no picture":
      return {
        en: "Choose a picture, or take this part out.",
        fr: "Choisissez une image, ou retirez cette partie.",
      };
    case "too long":
      return {
        en: `Use ${reason.most} characters at most. There are ${reason.has} now.`,
        fr: `Utilisez ${reason.most} caractères au plus. Il y en a ${reason.has}.`,
      };
    case "badly written":
      return {
        email: {
          en: "Write an email address, such as asha@example.com.",
          fr: "Écrivez une adresse e-mail, comme asha@example.com.",
        },
        url: {
          en: "Write a web address, such as https://example.com.",
          fr: "Écrivez une adresse web, comme https://example.com.",
        },
        phone: { en: "Write a phone number.", fr: "Écrivez un numéro de téléphone." },
      }[reason.format];
    case "too precise":
      return reason.decimals
        ? {
            en: `Use ${reason.decimals} decimals at most.`,
            fr: `Utilisez ${reason.decimals} décimales au plus.`,
          }
        : { en: "Write a whole number.", fr: "Écrivez un nombre entier." };
    case "too small":
      return { en: `This can't be below ${reason.least}.`, fr: `Le minimum est ${reason.least}.` };
    case "too large":
      return { en: `This can't be above ${reason.most}.`, fr: `Le maximum est ${reason.most}.` };
    case "no option":
      return { en: "Choose one of the options.", fr: "Choisissez une des options." };
    case "too few":
      return reason.has
        ? {
            en: `Add at least ${reason.least}. There are ${reason.has} now.`,
            fr: `Il en faut au moins ${reason.least}. Il y en a ${reason.has}.`,
          }
        : {
            en: `Add at least ${reason.least}. There are none yet.`,
            fr: `Ajoutez-en au moins ${reason.least}. Il n'y en a pas encore.`,
          };
    case "too many":
      return {
        en: `Keep ${reason.most} at most. There are ${reason.has} now.`,
        fr: `Gardez-en ${reason.most} au plus. Il y en a ${reason.has}.`,
      };
    case "another kind":
      return wordsForKind(reason.field);
    case "file gone":
      return {
        en: "This file isn't there any more. Choose it again.",
        fr: "Ce fichier n'est plus là. Choisissez-le à nouveau.",
      };
    case "refused file":
      return reason.why;
    case "other":
      return { en: "This can't be used here.", fr: "Cette valeur ne convient pas." };
  }
}

function wordsForKind(field: FieldDefinition): Words {
  switch (field.kind) {
    case "number":
      return { en: "Write a number.", fr: "Écrivez un nombre." };
    case "money":
      return {
        en: `Write an amount in ${field.currency}.`,
        fr: `Écrivez un montant en ${field.currency}.`,
      };
    case "date":
      return { en: "Choose a date.", fr: "Choisissez une date." };
    case "time":
      return { en: "Write a time, such as 18:30.", fr: "Écrivez une heure, comme 18:30." };
    case "datetime":
      return {
        en: "Choose another time. The clocks skip this one.",
        fr: "Choisissez une autre heure. Celle-ci n'existe pas au changement d'heure.",
      };
    case "transcript":
      return {
        en: "This file has no subtitles. Choose one that ends in .vtt or .srt.",
        fr: "Ce fichier n'a pas de sous-titres. Choisissez-en un qui se termine par .vtt ou .srt.",
      };
    case "slug":
      return {
        en: "Use letters or numbers.",
        fr: "Utilisez des lettres ou des chiffres.",
      };
    default:
      return { en: "This can't be used here.", fr: "Cette valeur ne convient pas." };
  }
}
