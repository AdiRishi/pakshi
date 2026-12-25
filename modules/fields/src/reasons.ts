import type { FieldDefinition } from "@repo/definition";
import type { TextLanguage } from "@repo/pages";
import * as Context from "effect/Context";

import { describeValue } from "./scalars.ts";

/** What is wrong with a value. It becomes a sentence for each kind of reader. */
export type Reason =
  | { readonly is: "required" }
  | { readonly is: "too long"; readonly most: number; readonly has: number }
  | { readonly is: "badly written"; readonly format: "email" | "phone" | "url" }
  | { readonly is: "too precise"; readonly decimals: number }
  | { readonly is: "too small"; readonly least: number }
  | { readonly is: "too large"; readonly most: number }
  | { readonly is: "no option"; readonly chosen: string; readonly options: readonly string[] }
  | { readonly is: "too few"; readonly least: number; readonly has: number }
  | { readonly is: "too many"; readonly most: number; readonly has: number }
  | { readonly is: "another kind"; readonly field: FieldDefinition }
  /** `why` is a whole sentence, such as "This image is damaged." */
  | { readonly is: "refused file"; readonly why: string; readonly fix: string | undefined }
  /** Something that only staff or the site's code can cause. */
  | { readonly is: "other"; readonly what: string };

/** The one for whoever reads the problems of this call. Staff read English. */
export const SpokenLanguage = Context.Reference<TextLanguage>("@repo/fields/SpokenLanguage", {
  defaultValue: () => "en",
});

/** For whoever wrote the code. It follows the name of the field. */
export function forDeveloper(reason: Reason): string {
  switch (reason.is) {
    case "badly written":
      return `needs ${{ email: "an email address", phone: "a phone number", url: "a web address, as in https://example.com" }[reason.format]}.`;
    case "too small":
      return `can't be below ${reason.least}.`;
    case "too large":
      return `can't be above ${reason.most}.`;
    case "no option":
      return `can't be "${reason.chosen}". Choose from ${reason.options.join(", ")}.`;
    case "another kind":
      return `needs ${describeValue(reason.field)}.`;
    case "refused file":
      return `was refused. ${reason.why}${reason.fix === undefined ? "" : ` ${reason.fix}`}`;
    default:
      return inEnglish(reason);
  }
}

function inEnglish(reason: Reason): string {
  switch (reason.is) {
    case "required":
      return "is required.";
    case "too long":
      return `can have ${reason.most} characters, and has ${reason.has}.`;
    case "badly written":
      return `needs ${{ email: "an email address", phone: "a phone number", url: "a web address that starts with https://" }[reason.format]}.`;
    case "too precise":
      return reason.decimals ? `can have ${reason.decimals} decimals.` : "needs a whole number.";
    case "too small":
      return `must be ${reason.least} or more.`;
    case "too large":
      return `must be ${reason.most} or less.`;
    case "no option":
      return "needs one of the options.";
    case "too few":
      return `needs at least ${reason.least}, and has ${reason.has}.`;
    case "too many":
      return `has room for ${reason.most}, and has ${reason.has}.`;
    case "another kind":
      return `needs ${kindInEnglish(reason.field)}.`;
    case "refused file":
      return `needs another file. ${reason.why}`;
    case "other":
      return reason.what;
  }
}

function kindInEnglish(field: FieldDefinition) {
  switch (field.kind) {
    case "money":
      return `an amount in ${field.currency}`;
    case "datetime":
      return "a day and a time";
    case "date":
      return "a day";
    case "reference":
      return "something that you choose";
    case "boolean":
      return "yes or no";
    default:
      return describeValue(field);
  }
}

function inFrench(reason: Reason): string {
  switch (reason.is) {
    case "required":
      return "Ce champ est obligatoire.";
    case "too long":
      return `${reason.most} caractères au maximum. Il y en a ${reason.has}.`;
    case "badly written":
      return `Indiquez ${{ email: "une adresse e-mail", phone: "un numéro de téléphone", url: "une adresse web qui commence par https://" }[reason.format]}.`;
    case "too precise":
      return reason.decimals
        ? `${reason.decimals} décimales au maximum.`
        : "Indiquez un nombre entier.";
    case "too small":
      return `Au moins ${reason.least}.`;
    case "too large":
      return `Au plus ${reason.most}.`;
    case "no option":
      return "Choisissez une des options.";
    case "too few":
      return `Au moins ${reason.least}. Il y en a ${reason.has}.`;
    case "too many":
      return `${reason.most} au maximum. Il y en a ${reason.has}.`;
    case "another kind":
      return `Indiquez ${kindInFrench(reason.field)}.`;
    case "refused file":
      return "Choisissez un autre fichier. Pour une photo, un JPEG de moins de 20 Mo convient.";
    case "other":
      return reason.what;
  }
}

function kindInFrench(field: FieldDefinition) {
  switch (field.kind) {
    case "number":
      return "un nombre";
    case "money":
      return `un montant en ${field.currency}`;
    case "datetime":
      return "un jour et une heure";
    case "date":
      return "un jour";
    case "image":
    case "file":
      return "un fichier";
    default:
      return "une autre valeur";
  }
}

/** For whoever filled it in, with the name that they see on the page. */
export const forPeople = (label: string, reason: Reason, language: TextLanguage) =>
  language === "fr" ? `${label} : ${inFrench(reason)}` : `${label} ${inEnglish(reason)}`;
