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
import {
  itemDetails,
  itemsIn,
  matchingItem,
  readItems,
  readText,
  storedOr,
} from "../stored/decode.ts";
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
 * changes. Only a matching approved value can keep a retired choice or an earlier size.
 */
export const problemsIn = (fields: Fields, stored: Stored, before?: Stored) =>
  check(fields, stored, "assign", "item", before);

export function countProblem(
  {
    optional,
    min = 0,
    max = Infinity,
  }: { readonly optional?: boolean; readonly min?: number; readonly max?: number },
  has: number,
): Reason | undefined {
  const least = optional && !has ? 0 : Math.max(min, 1);
  if (has < least) return { is: "too few", least, has };
  if (has > max) return { is: "too many", most: max, has };
  return undefined;
}

function check(
  fields: Fields,
  stored: Stored,
  mode: Check,
  paths: "item" | "definition" = "item",
  before?: Stored,
): Problem[] {
  const problems: Problem[] = [];

  const visit = (fields: Fields, values: Stored, place: Place, prior?: Stored) => {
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
      const previous = key in values ? prior?.[key] : undefined;
      if (mode === "assign") checkAssignment(field, value, here, report, previous);
      visitChildren(field, value, here, previous);
    }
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
    previous?: Stored,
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
    if (fields) visit(fields, values, place, previous);
  };

  const checkAssignment = (
    field: FieldDefinition,
    value: StoredValue,
    place: Place,
    report: (reason: Reason) => void,
    previous?: StoredValue,
  ) => {
    switch (field.kind) {
      case "select": {
        const chosen = Array.isArray(value) ? value : [value];
        const earlier = new Set(Array.isArray(previous) ? previous : [previous]);
        const count = countProblem(field, chosen.length);
        if (
          count &&
          (!chosen.length ||
            chosen.length !== earlier.size ||
            chosen.some((one) => !earlier.has(one)))
        )
          report(count);
        const wrong = chosen.find(
          (option) => !earlier.has(option) && !field.options.includes(textOf(option)),
        );
        if (wrong !== undefined)
          report({ is: "no option", chosen: textOf(wrong), options: field.options });
        return;
      }
      case "amount":
        if (
          Array.isArray(value) &&
          !field.currencies.includes(textOf(value[1])) &&
          !(Array.isArray(previous) && previous[0] === value[0] && previous[1] === value[1])
        )
          report({ is: "another kind", field });
        return;
      case "price": {
        const has = amountsOf(field, value).map(({ $money: [, currency] }) => currency);
        const missing = field.currencies.filter((currency) => !has.includes(currency));
        if (missing.length) report({ is: "no amount", currencies: missing });
        return;
      }
      case "reference": {
        const count = Array.isArray(value) && countProblem(field, value.length);
        if (count) report(count);
        return;
      }
      case "text":
        for (const reason of wrongInText(field, textOf(value)))
          if (value !== previous || reason.is !== "too long") report(reason);
        return;
      case "number":
        for (const reason of wrongInNumber(field, Number(value)))
          if (value !== previous || reason.is === "too precise") report(reason);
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

  const visitChildren = (
    field: FieldDefinition,
    value: StoredValue,
    place: Place,
    previous?: StoredValue,
  ) => {
    switch (field.kind) {
      case "group":
        visit(field.fields, readItems(value)?.[0] ?? {}, place, readItems(previous ?? null)?.[0]);
        return;
      case "list":
      case "blocks": {
        const items = readItems(value) ?? [];
        const prior = previous ? itemsIn(field, previous) : [];
        const match = prior.length ? matchingItem(prior) : undefined;
        let same = items.length > 0 && items.length === prior.length;
        const ids = new Set<string>();
        for (const [index, item] of items.entries()) {
          const details = itemDetails(field, item);
          const here = itemOf(place, field, index, details.type);
          const before = match?.(details);
          if (!before) same = false;
          visitItem(ids, details, item, itemPlace(place, here, details), before);
        }
        const count = mode === "assign" && !same && countProblem(field, items.length);
        if (count) problems.push(problemAt(place, count));
        return;
      }
      case "richText": {
        const match = previous ? matchingItem(itemsIn(field, previous)) : undefined;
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
              match?.(details),
            );
          } else if (part.attrs.image === null)
            problems.push(problemAt(paths === "item" ? here : place, { is: "no picture" }));
        }
        return;
      }
      default:
    }
  };

  visit(fields, stored, [], before);
  return problems;
}
