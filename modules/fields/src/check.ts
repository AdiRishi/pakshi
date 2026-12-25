import type { FieldDefinition, Fields, Json } from "@repo/definition";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { keyOf } from "./keys.ts";
import { inside, itemOf, problemAt, type Place, type Problem } from "./problems.ts";
import type { Reason } from "./reasons.ts";
import { isOptional, textOf } from "./scalars.ts";
import type { Stored } from "./values.ts";

const readItems = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const formats = {
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/u,
  phone: /^\+?[\d\s().-]{5,}$/u,
  url: /^https?:\/\/[^\s/]+\S*$/u,
};

/**
 * Compares stored values with what their fields allow. Give it only the fields that somebody
 * changes: what was saved under older rules stays as it is until then.
 */
export function problemsIn(fields: Fields, stored: Stored): Problem[] {
  const problems: Problem[] = [];

  const visit = (fields: Fields, values: Stored, place: Place) => {
    for (const [name, field] of Object.entries(fields)) {
      // Pakshi fills these in.
      if (field.kind === "privateLink" || field.kind === "slug") continue;
      const here = inside(place, name, field);
      const report = (reason: Reason) => problems.push(problemAt(here, reason));
      const value = values[keyOf(name, field)] ?? null;
      const isBlank = value === null || (Predicate.isString(value) && !value.trim());
      if (isBlank && !isOptional(field)) report({ is: "required" });
      else if (value !== null) checkValue(field, value, here, report);
    }
  };

  const checkCount = (
    { min = 0, max = Infinity }: { readonly min?: number; readonly max?: number },
    items: readonly Json[],
    report: (reason: Reason) => void,
  ) => {
    if (items.length < min) report({ is: "too few", least: min, has: items.length });
    if (items.length > max) report({ is: "too many", most: max, has: items.length });
  };

  const checkValue = (
    field: FieldDefinition,
    value: Json,
    place: Place,
    report: (reason: Reason) => void,
  ) => {
    switch (field.kind) {
      case "text": {
        const text = textOf(value);
        const { maxLength = Infinity, format } = field;
        if (text.length > maxLength) report({ is: "too long", most: maxLength, has: text.length });
        if (format && text && !formats[format].test(text)) report({ is: "badly written", format });
        return;
      }
      case "number": {
        const { min = -Infinity, max = Infinity, decimals = 0 } = field;
        const number = Number(value);
        if (Number(number.toFixed(decimals)) !== number) report({ is: "too precise", decimals });
        if (number < min) report({ is: "too small", least: min });
        if (number > max) report({ is: "too large", most: max });
        return;
      }
      case "select": {
        const chosen = Array.isArray(value) ? value : [value];
        checkCount(field, chosen, report);
        const wrong = chosen.find((option) => !field.options.includes(textOf(option)));
        if (wrong !== undefined)
          report({ is: "no option", chosen: textOf(wrong), options: field.options });
        return;
      }
      case "reference":
        if (Array.isArray(value)) checkCount(field, value, report);
        return;
      case "list":
      case "blocks": {
        const items = Option.getOrElse(readItems(value), () => []);
        if (field.kind === "list") checkCount(field, items, report);
        for (const [index, item] of items.entries()) {
          const itemFields = field.kind === "list" ? field.fields : field.types[textOf(item.type)];
          visit(itemFields ?? {}, item, itemOf(place, index));
        }
        return;
      }
      default:
    }
  };

  visit(fields, stored, []);
  return problems;
}
