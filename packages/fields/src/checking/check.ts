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
import { itemDetails, readItems, readText, storedOr } from "../stored/decode.ts";
import { keyOf } from "../stored/keys.ts";
import { isNothing, textOf } from "../stored/scalars.ts";
import { type Stored, storedInside, type StoredValue } from "../stored/values.ts";
import { linkedFile, partsIn } from "../text/rich-text.ts";
import {
  checkId,
  inside,
  itemOf,
  partOf,
  problemAt,
  type Place,
  type Problem,
} from "./problems.ts";
import type { Reason } from "./reasons.ts";

type Check = "read" | "assign";

/** Whether nobody has written anything. Spaces are nothing, and so is a text of empty paragraphs. */
function isBlank(field: FieldDefinition, value: Json, mode: Check) {
  if (mode === "read") {
    if (field.kind === "price") return !amountsOf(field, value).length;
    if (isNothing(value)) return true;
  }
  if (value === null) return true;
  if (field.kind !== "richText") return Predicate.isString(value) && isBlankText(value);
  const [document = null, plain = ""] = readText(value) ?? [];
  return !plain.trim() && !partsIn(document).length;
}

/** Check what a reader gets, including defaults. A retired option still counts. */
export const shapeProblems = (
  fields: Fields,
  stored: Stored,
  paths: "item" | "definition" = "item",
) => check(fields, stored, "read", paths);

/**
 * Compares stored values with what their fields allow. Give it only the fields that somebody
 * changes: what was saved under older rules stays as it is until then.
 */
export const problemsIn = (fields: Fields, stored: Stored) => check(fields, stored, "assign");

function check(
  fields: Fields,
  stored: Stored,
  mode: Check,
  paths: "item" | "definition" = "item",
): Problem[] {
  const problems: Problem[] = [];

  const visit = (fields: Fields, values: Stored, place: Place) => {
    for (const [name, field] of Object.entries(fields)) {
      // Pakshi fills these in.
      if (field.kind === "privateLink" || field.kind === "slug") continue;
      const here = inside(place, name, field);
      const report = (reason: Reason) => problems.push(problemAt(here, reason));
      // An explicit null clears an assignment. Readers still see a required field's default.
      const key = keyOf(name, field);
      const value =
        mode === "assign" && key in values ? (values[key] ?? null) : storedOr(name, field, values);
      if (!isOptional(field) && isBlank(field, value, mode)) {
        report({ is: "required" });
        continue;
      }
      if (value === null) continue;
      if (mode === "assign") checkAssignment(field, value, here, report);
      visitChildren(field, value, here);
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

  // Group release diagnostics by declared path. A removed type is no longer in the definition.
  const itemPlace = (
    parent: Place,
    item: Place,
    { type, fields }: ReturnType<typeof itemDetails>,
  ) => (paths === "item" ? item : type && fields ? inside(parent, type, {}) : parent);

  const visitItem = (
    ids: Set<string>,
    { id, fields }: ReturnType<typeof itemDetails>,
    values: Stored,
    place: Place,
  ) => {
    if (mode === "read") {
      checkId(ids, id, place, problems);
      if (!fields)
        problems.push(
          problemAt(place, {
            is: "other",
            what: "needs a block type this release can display. Migrate the block before removing its renderer.",
          }),
        );
    }
    if (fields) visit(fields, values, place);
  };

  const checkAssignment = (
    field: FieldDefinition,
    value: StoredValue,
    place: Place,
    report: (reason: Reason) => void,
  ) => {
    switch (field.kind) {
      case "select": {
        const chosen = Array.isArray(value) ? value : [value];
        checkCount(field, chosen, report);
        const wrong = chosen.find((option) => !field.options.includes(textOf(option)));
        if (wrong !== undefined)
          report({ is: "no option", chosen: textOf(wrong), options: field.options });
        return;
      }
      case "price": {
        const has = amountsOf(field, value).map(({ $money: [, currency] }) => currency);
        const missing = field.currencies.filter((currency) => !has.includes(currency));
        if (missing.length) report({ is: "no amount", currencies: missing });
        return;
      }
      case "reference":
      case "list":
      case "blocks":
        if (Array.isArray(value)) checkCount(field, value, report);
        return;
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
      case "address": {
        const address = readAddress(value);
        for (const { part, label, says, why } of address ? wrongPartsOf(address) : [])
          problems.push(
            problemAt([...place, { name: part, label }], { is: "wrong part", says, why }),
          );
        return;
      }
      default:
    }
  };

  const visitChildren = (field: FieldDefinition, value: StoredValue, place: Place) => {
    switch (field.kind) {
      case "group":
        visit(field.fields, readItems(value)?.[0] ?? {}, place);
        return;
      case "list":
      case "blocks": {
        const items = readItems(value) ?? [];
        const ids = new Set<string>();
        for (const [index, item] of items.entries()) {
          const details = itemDetails(field, item);
          const here = itemOf(place, field, index, details.type);
          visitItem(ids, details, item, itemPlace(place, here, details));
        }
        return;
      }
      case "richText": {
        const ids = new Set<string>();
        for (const [index, part] of partsIn(readText(value)?.[0] ?? null).entries()) {
          const here = partOf(place, index, field, part);
          if (part.type === "block") {
            const details = itemDetails(field, part.attrs);
            visitItem(
              ids,
              details,
              storedInside(part.attrs.values),
              itemPlace(place, here, details),
            );
          } else if (part.attrs.image === null)
            problems.push(problemAt(paths === "item" ? here : place, { is: "no picture" }));
        }
        return;
      }
      default:
    }
  };

  visit(fields, stored, []);
  return problems;
}
