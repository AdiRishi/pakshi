import { decimalsOf, type FieldDefinition, type Fields, type Json } from "@repo/definition";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { inside, problemAt } from "../values/problems.ts";

/** The inputs that `<Form>` adds by itself. No field can have such a name. */
export const own = { trap: "pakshi.website", opened: "pakshi.opened", waited: "pakshi.waited" };
export const answerPrefix = "answers.";

const single = (form: FormData, name: string) => {
  const value = form.get(name);
  return Predicate.isString(value) ? value.trim() : "";
};
const several = (form: FormData, name: string) =>
  form.getAll(name).flatMap((value) => (Predicate.isString(value) && value ? [value] : []));

/** An amount as people type it, such as "12.50" or "12,5". */
function readAmount(text: string, currency: string): Json {
  const [, whole = "", part = ""] =
    /^(\d+)(?:[.,](\d+))?$/u.exec(text.replaceAll(/\s/gu, "")) ?? [];
  const decimals = decimalsOf(currency);
  if (!whole || part.length > decimals) return text;
  return { $money: [Number(whole + part.padEnd(decimals, "0")), currency] };
}

/** What a time input sends is a clock's time where the business is, such as "2027-03-01T09:00". */
function readTime(text: string, timeZone: string): Json {
  const time = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/u.test(text)
    ? DateTime.makeZoned(`${text}Z`, { timeZone, adjustForTimeZone: true })
    : Option.none();
  return Option.match(time, {
    onNone: () => text,
    onSome: (known) => ({ $date: new Date(DateTime.toEpochMillis(known)).toISOString() }),
  });
}

/**
 * Turns the texts of a form into values of the wire. A text that doesn't fit goes on as it is, so
 * that the check of the field says what is wrong with it.
 */
export function readForm(form: FormData, fields: Fields, timeZone: string) {
  const files: File[] = [];

  const readValue = (name: string, field: FieldDefinition): Json | undefined => {
    const text = single(form, name);
    switch (field.kind) {
      // A box that isn't ticked sends nothing.
      case "boolean":
        return text !== "" && text !== "false";
      case "number":
        return text === "" ? null : Number.isFinite(Number(text)) ? Number(text) : text;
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
      case "text":
      case "date":
        return text || null;
      default:
        return undefined;
    }
  };

  const values: [string, Json][] = [];
  for (const [name, field] of Object.entries(fields)) {
    const value = readValue(name, field);
    if (value !== undefined && (value !== null || form.has(name))) values.push([name, value]);
  }
  return { values: Object.fromEntries(values), files };
}

/** An input with a name that nothing reads would lose what somebody wrote in it. */
export function unknownInputs(form: FormData, known: readonly string[]) {
  const names = new Set([...known, ...Object.values(own)]);
  return [...new Set(form.keys())]
    .filter((name) => !names.has(name))
    .map((name) => problemAt(inside([], name, {}), { is: "other", what: "isn't in this form." }));
}
