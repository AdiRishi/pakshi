import type { FieldDefinition, Fields, Json } from "@repo/definition";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { keyOf } from "../schema/layout.ts";
import type { Problem, Stored } from "./encode.ts";
import { isOptional, textOf } from "./scalars.ts";

const readItems = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const formats = {
  email: { pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/u, name: "an email address" },
  phone: { pattern: /^\+?[\d\s().-]{5,}$/u, name: "a phone number" },
  url: { pattern: /^https?:\/\/[^\s/]+\S*$/u, name: "a web address, as in https://example.com" },
};

/**
 * Compares stored values with what their fields allow. Give it only the fields that somebody
 * changes: what was saved under older rules stays as it is until then.
 */
export function problemsIn(collection: string, fields: Fields, stored: Stored): Problem[] {
  const problems: Problem[] = [];

  const visit = (fields: Fields, values: Stored, path: string) => {
    for (const [name, field] of Object.entries(fields)) {
      // Pakshi fills these in.
      if (field.kind === "privateLink" || field.kind === "slug") continue;
      const place = path ? `${path}.${name}` : name;
      const report = (what: string, code: Problem["code"] = "invalid") =>
        problems.push({
          code,
          field: place.split(".")[0] ?? name,
          message: `${collection}.${place} ${what}`,
        });
      const value = values[keyOf(name, field)] ?? null;
      const isBlank = value === null || (Predicate.isString(value) && !value.trim());
      if (isBlank && !isOptional(field)) report("is required.");
      else if (value !== null) checkValue(field, value, place, report);
    }
  };

  const checkItems = (
    { min = 0, max = Infinity }: { readonly min?: number; readonly max?: number },
    items: readonly Stored[],
    report: (what: string) => void,
  ) => {
    if (items.length < min) report(`needs at least ${min}, and has ${items.length}.`);
    if (items.length > max) report(`has room for ${max}, and has ${items.length}.`);
  };

  const checkValue = (
    field: FieldDefinition,
    value: Json,
    place: string,
    report: (what: string, code?: Problem["code"]) => void,
  ) => {
    switch (field.kind) {
      case "text": {
        const text = textOf(value);
        const { maxLength = Infinity, format } = field;
        if (text.length > maxLength)
          report(`can have ${maxLength} characters, and has ${text.length}.`);
        if (format && text && !formats[format].pattern.test(text))
          report(`needs ${formats[format].name}.`);
        return;
      }
      case "number": {
        const { min = -Infinity, max = Infinity, decimals = 0 } = field;
        const number = Number(value);
        if (Number(number.toFixed(decimals)) !== number)
          report(decimals ? `can have ${decimals} decimals.` : "needs a whole number.");
        if (number < min) report(`can't be below ${min}.`, "out_of_range");
        if (number > max) report(`can't be above ${max}.`, "out_of_range");
        return;
      }
      case "select": {
        const chosen = Array.isArray(value) ? value : [value];
        const wrong = chosen.find((option) => !field.options.includes(textOf(option)));
        if (wrong !== undefined)
          report(`can't be "${textOf(wrong)}". Choose from ${field.options.join(", ")}.`);
        return;
      }
      case "list":
      case "blocks": {
        const items = Option.getOrElse(readItems(value), () => []);
        if (field.kind === "list") checkItems(field, items, report);
        for (const [index, item] of items.entries()) {
          const inside = field.kind === "list" ? field.fields : field.types[textOf(item.type)];
          visit(inside ?? {}, item, `${place}.${index + 1}`);
        }
        return;
      }
      default:
    }
  };

  visit(fields, stored, "");
  return problems;
}
