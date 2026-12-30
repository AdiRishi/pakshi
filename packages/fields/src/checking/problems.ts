import { blockLabelOf, isTranslated, labelOf, type FieldDefinition } from "@repo/definition";
import { inEnglish } from "@repo/definition/texts";
import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Part } from "../text/rich-text.ts";
import { forDeveloper, sayTo, type Reason } from "./reasons.ts";

/** One mistake in some values. */
export interface Problem {
  readonly code: "invalid" | "out_of_range";
  /** The field of the collection, also when the mistake is deep inside it. */
  readonly field: string;
  /** Where it is, such as "sections.2.title". The first item of a list is 1. */
  readonly path: string;
  /** What people call that place, such as "Sections, 2, Title". */
  readonly label: string;
  /** What people call the innermost part of it, such as "Title". */
  readonly name: string;
  readonly reason: Reason;
  /** The language of a draft. */
  readonly language?: string;
  /** Whether each language has a value of its own there. */
  readonly isOwn: boolean;
}

/** Where some values are: in the fields of a collection, or in an item of a list in it. */
export type Place = readonly {
  readonly name: string;
  readonly label: string;
  /** Whether each language has a value of its own. */
  readonly isOwn?: boolean;
}[];

export const inside = (
  place: Place,
  name: string,
  field: Parameters<typeof labelOf>[1] | FieldDefinition,
): Place => [
  ...place,
  { name, label: labelOf(name, field), isOwn: "kind" in field && isTranslated(field) },
];
/** An item by its place, and a block of a page also by its kind, as in "2. Quote". */
export const itemLabel = (field: FieldDefinition, index: number, type: string | undefined) =>
  field.kind === "blocks" && type ? `${index + 1}. ${blockLabelOf(field, type)}` : `${index + 1}`;
export const itemOf = (
  place: Place,
  field: FieldDefinition,
  index: number,
  type?: string,
): Place => [...place, { name: String(index + 1), label: itemLabel(field, index, type) }];
/** A picture or a block in a formatted text. Nobody counts those, so a block goes by its label. */
export const partOf = (
  place: Place,
  index: number,
  field: Parameters<typeof blockLabelOf>[0],
  part: Part,
): Place => {
  const name = String(index + 1);
  const label = part.type === "block" ? blockLabelOf(field, part.attrs.block) : name;
  return [...place, { name, label }];
};

export const problemAt = (place: Place, reason: Reason): Problem => ({
  code: reason.is === "too small" || reason.is === "too large" ? "out_of_range" : "invalid",
  field: place[0]?.name ?? "",
  path: place.map(({ name }) => name).join("."),
  label: place.map(({ label }) => label).join(", "),
  name: place.at(-1)?.label ?? "",
  isOwn: place.some(({ isOwn = false }) => isOwn),
  reason,
});

/** IDs are unique within one list or document, including blocks in quotes. */
export function checkId(ids: Set<string>, id: string, place: Place, problems: Problem[]) {
  if (!id || ids.has(id))
    problems.push(problemAt(place, { is: "other", what: "needs a unique item ID." }));
  ids.add(id);
}

/** For the developer. A file is about one collection, so only the code needs its name. */
function inWords({ path, reason, language }: Problem, collection = "") {
  const line = `${collection}${path} ${forDeveloper(reason)}`;
  return language === undefined ? line : `In ${language}: ${line}`;
}

/** Tells the caller what to correct. */
export const refuseProblems = Effect.fnUntraced(function* (
  collection: string,
  problems: readonly Problem[],
) {
  if (!problems.length) return;
  const isInvalid = problems.some(({ code }) => code === "invalid");
  return yield* new Refusal({
    code: isInvalid ? "invalid" : "out_of_range",
    message: problems.map((one) => inWords(one, `${collection}.`)).join("\n"),
    collection,
    fields: [...new Set(problems.map(({ field }) => field))],
    problems: problems.map((one) => {
      const { field, path, label, reason, language } = one;
      const says = sayTo(reason);
      return {
        field,
        path,
        label,
        message: inEnglish(says),
        says,
        wrong: inWords(one),
        ...(language === undefined ? undefined : { language }),
      };
    }),
  });
});
