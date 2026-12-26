import { type FieldDefinition, type Fields } from "@repo/definition";
import { decimalsOf, readDecimal } from "@repo/definition/values";
import { formInputs, wireDate, wireMoney, type Json } from "@repo/definition/wire";
import { inside, momentOf, partsOfAddress, problemAt } from "@repo/fields";
import * as Predicate from "effect/Predicate";

export const answerPrefix = "answers.";

const single = (form: FormData, name: string) => {
  const value = form.get(name);
  return Predicate.isString(value) ? value.trim() : "";
};
const several = (form: FormData, name: string) =>
  form.getAll(name).flatMap((value) => (Predicate.isString(value) && value ? [value] : []));

const readAmount = (text: string, currency: string): Json => {
  const amount = readDecimal(text, decimalsOf(currency));
  return amount ? wireMoney(amount.units, currency) : text;
};

/** A number with too many decimals goes on, so that the visitor hears how many there can be. */
const readNumber = (text: string, decimals = 0): Json =>
  readDecimal(text, decimals)?.value ?? (Number.isFinite(Number(text)) ? Number(text) : text);

/** What a time input sends is a clock's time where the business is, such as "2027-03-01T09:00". */
function readTime(text: string, timeZone: string): Json {
  const moment = momentOf(text, timeZone);
  return moment === undefined ? text : wireDate(new Date(moment));
}

/**
 * Turns the texts of a form into values of the wire. A text that doesn't fit goes on as it is, so
 * that the check of the field says what is wrong with it.
 */
export function readForm(form: FormData, fields: Fields, timeZone: string) {
  const files: File[] = [];
  const readParts = (parts: readonly string[], prefix: string) =>
    Object.fromEntries(parts.map((part) => [part, single(form, prefix + part)]));

  const readValue = (name: string, field: FieldDefinition): Json | undefined => {
    const text = single(form, name);
    switch (field.kind) {
      // A box that isn't ticked sends nothing.
      case "boolean":
        return text !== "" && text !== "false";
      case "number":
        return text === "" ? null : readNumber(text, field.decimals);
      case "money":
        return text === "" ? null : readAmount(text, field.currency);
      case "datetime":
        return text === "" ? null : readTime(text, timeZone);
      case "select":
      case "reference":
        return field.many ? several(form, name) : text || null;
      case "image":
      case "file": {
        const file = form.get(name);
        // Browsers send an empty file for an input that nobody used.
        if (!(file instanceof File) || !file.size) return null;
        files.push(file);
        return { $file: files.length - 1 };
      }
      case "address": {
        const address = readParts(partsOfAddress, `${name}.`);
        return Object.values(address).some(Boolean) ? address : null;
      }
      case "group": {
        const group = readAll(field.fields, `${name}.`);
        const isEmpty = Object.values(group).every((value) => value === null || value === false);
        return field.optional && isEmpty ? null : group;
      }
      case "text":
      case "date":
      case "time":
        return text || null;
      default:
        return undefined;
    }
  };

  function readAll(all: Fields, prefix = ""): { [name: string]: Json } {
    const values: [string, Json][] = [];
    for (const [name, field] of Object.entries(all)) {
      const value = readValue(prefix + name, field);
      if (value !== undefined && (value !== null || form.has(prefix + name)))
        values.push([name, value]);
    }
    return Object.fromEntries(values);
  }
  return { values: readAll(fields), files };
}

/** The names of the inputs for some fields. What is inside a group or an address has a dot in it. */
export const inputsFor = (fields: Fields, prefix = ""): readonly string[] =>
  Object.entries(fields).flatMap(([name, field]) => {
    const input = prefix + name;
    if (field.kind === "group") return inputsFor(field.fields, `${input}.`);
    return field.kind === "address" ? partsOfAddress.map((part) => `${input}.${part}`) : [input];
  });

/** An input with a name that nothing reads would lose what somebody wrote in it. */
export function unknownInputs(form: FormData, known: readonly string[]) {
  const names = new Set([...known, ...Object.values(formInputs)]);
  return [...new Set(form.keys())]
    .filter((name) => !names.has(name))
    .map((name) => problemAt(inside([], name, {}), { is: "other", what: "isn't in this form." }));
}
