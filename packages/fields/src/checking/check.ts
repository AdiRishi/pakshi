import {
  type FieldDefinition,
  type Fields,
  isBlankText,
  wrongInNumber,
  wrongInText,
  isOptional,
} from "@repo/definition";
import { isSafeLink, type Json } from "@repo/definition/wire";
import * as Predicate from "effect/Predicate";

import { readAddress, wrongPartsOf } from "../address.ts";
import { amountsOf } from "../money.ts";
import { readItems, readText, storedOr } from "../stored/decode.ts";
import { keyOf } from "../stored/keys.ts";
import { holdsMany, textOf } from "../stored/scalars.ts";
import { type Stored, storedInside, type StoredValue } from "../stored/values.ts";
import { linkedFile, partsIn } from "../text/rich-text.ts";
import { inside, itemOf, partOf, problemAt, type Place, type Problem } from "./problems.ts";
import type { Reason } from "./reasons.ts";

/** Whether nobody has written anything. Spaces are nothing, and so is a text of empty paragraphs. */
function isBlank(field: FieldDefinition, value: Json) {
  if (value === null) return true;
  if (field.kind !== "richText") return Predicate.isString(value) && isBlankText(value);
  const [document = null, plain = ""] = readText(value) ?? [];
  return !plain.trim() && !partsIn(document).length;
}

const scalarKinds = new Set<FieldDefinition["kind"]>([
  "text",
  "number",
  "money",
  "boolean",
  "date",
  "datetime",
  "time",
  "select",
  "file",
  "link",
  "reference",
  "account",
]);

/** A retired option still counts. Check what a reader gets, including defaults. */
export function missingScalars(fields: Fields, stored: Stored): Problem[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    if (isOptional(field) || !scalarKinds.has(field.kind) || holdsMany(field)) return [];
    return isBlank(field, storedOr(name, field, stored))
      ? [problemAt(inside([], name, field), { is: "required" })]
      : [];
  });
}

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
      const key = keyOf(name, field);
      // Whoever reads it gets the default of what nobody wrote. An emptied value stays empty.
      const value = key in values ? (values[key] ?? null) : storedOr(name, field, values);
      if (isBlank(field, value) && !isOptional(field)) report({ is: "required" });
      else if (value !== null) checkValue(field, value, here, report);
    }
  };

  const checkCount = (
    {
      optional,
      min = 0,
      max = Infinity,
    }: { readonly optional?: boolean; readonly min?: number; readonly max?: number },
    items: readonly Json[],
    report: (reason: Reason) => void,
  ) => {
    // Somebody who takes every item out of an optional list leaves it empty.
    const least = optional && !items.length ? 0 : Math.max(min, 1);
    if (items.length < least) report({ is: "too few", least, has: items.length });
    if (items.length > max) report({ is: "too many", most: max, has: items.length });
  };

  const checkValue = (
    field: FieldDefinition,
    value: StoredValue,
    place: Place,
    report: (reason: Reason) => void,
  ) => {
    switch (field.kind) {
      case "text":
        for (const reason of wrongInText(field, textOf(value))) report(reason);
        return;
      case "number":
        for (const reason of wrongInNumber(field, Number(value))) report(reason);
        return;
      case "link":
        if (!linkedFile(textOf(value)) && !isSafeLink(textOf(value)))
          report({ is: "badly written", format: "url" });
        return;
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
      case "price": {
        const has = amountsOf(field, value).map(({ $money: [, currency] }) => currency);
        const missing = field.currencies.filter((currency) => !has.includes(currency));
        if (missing.length) report({ is: "no amount", currencies: missing });
        return;
      }
      case "group":
        visit(field.fields, readItems(value)?.[0] ?? {}, place);
        return;
      case "address": {
        const address = readAddress(value);
        for (const { part, label, says, why } of address ? wrongPartsOf(address) : [])
          problems.push(
            problemAt([...place, { name: part, label }], { is: "wrong part", says, why }),
          );
        return;
      }
      case "list":
      case "blocks": {
        const items = readItems(value) ?? [];
        checkCount(field, items, report);
        for (const [index, item] of items.entries()) {
          const itemFields = field.kind === "list" ? field.fields : field.types[textOf(item.type)];
          visit(itemFields ?? {}, item, itemOf(place, field, index, textOf(item.type)));
        }
        return;
      }
      case "richText":
        for (const [index, part] of partsIn(readText(value)?.[0] ?? null).entries()) {
          const here = partOf(place, index, field, part);
          if (part.type === "block")
            visit(field.blocks?.[part.attrs.block] ?? {}, storedInside(part.attrs.values), here);
          else if (part.attrs.image === null) problems.push(problemAt(here, { is: "no picture" }));
        }
        return;
      default:
    }
  };

  visit(fields, stored, []);
  return problems;
}
