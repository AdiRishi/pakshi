import type { CollectionDefinition } from "@repo/definition";
import { includedName } from "@repo/definition/check";
import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { DataInput, Row } from "../contract/index.ts";
import { isContent, type Collection } from "../schema/layout.ts";

/** What a read brings of each entry. */
export interface Selected {
  /** Whether it needs this one, also if only `include` does. */
  readonly needs: (name: string) => boolean;
  /** Leaves out everything else of an entry that is ready to go. */
  readonly pick: (row: Row) => Row;
}
const everything: Selected = { needs: () => true, pick: (row) => row };

/** Finding the address of a page in every language is a query for each entry. */
export const needsAddresses = (needs: Selected["needs"]) => ["url", "seo", "languages"].some(needs);

/** What an entry has beside its fields. */
const systemNames = (definition: CollectionDefinition) =>
  isContent(definition)
    ? [
        "id",
        "publishedAt",
        "updatedAt",
        "language",
        "languages",
        ...(definition.path === undefined ? [] : ["url", "seo"]),
      ]
    : [
        "id",
        "version",
        "createdAt",
        "updatedAt",
        ...(definition.owned ? ["accountId"] : []),
        ...(definition.made === "records" ? ["paymentId"] : []),
        ...(definition.moderated ? ["moderation"] : []),
      ];

/** Reads `select`. Without it, an entry comes with everything. */
export const readSelect = Effect.fnUntraced(function* (
  { name, definition, fields }: Collection,
  {
    select,
    include,
    withPrivate,
  }: Pick<DataInput<"data.list">, "select" | "include" | "withPrivate">,
) {
  if (!select) return everything;
  const known = [...systemNames(definition), ...fields.keys()];
  const unknown = select.find((one) => !known.includes(one));
  if (unknown !== undefined)
    return yield* new Refusal({
      code: "invalid",
      message: `${name} has no "${unknown}" to select. It has ${known.join(", ")}.`,
      collection: name,
    });
  const hidden = select.find((one) => {
    const field = fields.get(one)?.field;
    return field?.kind === "privateLink" || (field && "private" in field && field.private);
  });
  if (hidden !== undefined && !withPrivate)
    return yield* new Refusal({
      code: "invalid",
      message: `${name}.${hidden} is private, so select brings it only with withPrivate: true.`,
      fix: "Add withPrivate: true, and check first that this visitor may see it.",
      collection: name,
      fields: [hidden],
    });
  const chosen = new Set(select);
  const followed = [...fields.values()].flatMap((stored) => {
    const included = includedName(stored.name, stored.field);
    return included && include.includes(included) ? [stored.name] : [];
  });
  // Whether subtitles still fit depends on the recording that they are of.
  const recordings = [...fields.values()].flatMap(({ name: one, field }) =>
    chosen.has(one) && field.kind === "transcript" ? (field.from ?? []) : [],
  );
  const needed = new Set([...chosen, ...followed, ...recordings]);
  const shown = new Set(["id", "opened", ...chosen, ...include]);
  return {
    needs: (one) => needed.has(one),
    pick: (row) => Object.fromEntries(Object.entries(row).filter(([one]) => shown.has(one))),
  } satisfies Selected;
});
