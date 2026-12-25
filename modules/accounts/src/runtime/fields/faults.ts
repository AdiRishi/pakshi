import type { TextLanguage } from "@repo/pages";
import { Refusal } from "@repo/runtime";

import type { Fault, Faults } from "./values.ts";

const kinds = {
  text: "a text",
  number: "a number",
  boolean: "true or false",
  money: "an amount in its currency",
  date: 'a day, as in "2027-02-14"',
  datetime: "a Date",
  select: "one of its options",
  reference: "an ID",
  image: "a picture",
  file: "a file",
};

function forDeveloper(fault: Fault) {
  switch (fault.is) {
    case "missing":
      return "is required.";
    case "wrong_kind":
      return `needs ${kinds[fault.needs]}.`;
    case "too_long":
      return `can have ${fault.max} characters.`;
    case "wrong_format":
      return {
        email: "needs an email address.",
        url: "needs a web address.",
        phone: "needs a phone number.",
      }[fault.format];
    case "too_precise":
      return fault.decimals ? `can have ${fault.decimals} decimals.` : "needs a whole number.";
    case "too_small":
      return `can't be below ${fault.min}.`;
    case "too_large":
      return `can't be above ${fault.max}.`;
    case "no_option":
      return `can only be ${fault.options.join(", ")}.`;
    case "bad_file":
      return `was refused. ${fault.reason}`;
  }
}

/** Tells the site's code what to correct. */
export const refusalFor = (faults: Faults) =>
  new Refusal({
    code: [...faults.values()].every(({ is }) => is === "too_small" || is === "too_large")
      ? "out_of_range"
      : "invalid",
    message: [...faults]
      .map(([name, fault]) => `accounts.${name} ${forDeveloper(fault)}`)
      .join("\n"),
    fields: [...faults.keys()],
  });

/** Tells visitors the same, next to the input. */
export function wordsFor(fault: Fault, language: TextLanguage): string {
  const say = (en: string, fr: string) => ({ en, fr })[language];
  switch (fault.is) {
    case "missing":
      return say("Please fill this in.", "Remplissez ce champ.");
    case "wrong_kind":
      return fault.needs === "number" || fault.needs === "money"
        ? say("Write a number.", "Écrivez un nombre.")
        : fault.needs === "date" || fault.needs === "datetime"
          ? say("Choose a date.", "Choisissez une date.")
          : say("This can't be used here.", "Cette valeur ne convient pas.");
    case "too_long":
      return say(
        `Use ${fault.max} characters at most.`,
        `Utilisez ${fault.max} caractères au plus.`,
      );
    case "wrong_format":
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
      }[fault.format];
    case "too_precise":
      return fault.decimals
        ? say(
            `Use ${fault.decimals} decimals at most.`,
            `Utilisez ${fault.decimals} décimales au plus.`,
          )
        : say("Write a whole number.", "Écrivez un nombre entier.");
    case "too_small":
      return say(`This can't be below ${fault.min}.`, `Le minimum est ${fault.min}.`);
    case "too_large":
      return say(`This can't be above ${fault.max}.`, `Le maximum est ${fault.max}.`);
    case "no_option":
      return say("Choose one of the options.", "Choisissez une des options.");
    case "bad_file":
      return say(
        "This file can't be used. Try another one.",
        "Ce fichier ne convient pas. Essayez-en un autre.",
      );
  }
}
