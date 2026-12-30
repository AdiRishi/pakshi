import type { CapacityRule } from "@repo/definition";
import { holdsMany } from "@repo/fields";

import { valueOf } from "../conditions/sql.ts";
import { waitingIn } from "../conditions/waiting.ts";
import { isContent, priceOrder, type Collection } from "./layout.ts";
import { identifier } from "./text.ts";

export interface Index {
  /** It says what the index holds, so the same name is always the same index. */
  readonly name: string;
  readonly table: string;
  readonly sql: string;
}

/** The fields that a rule of `capacity` compares, which say which places are meant. */
export const placeFields = ({ max, per = [] }: CapacityRule) => [
  ...(Number.isFinite(max) ? [] : Object.keys(max)),
  ...per,
];

/**
 * What this release looks entries up by. None of them is unique, although `unique` rules are among
 * them: the live release may have other rules, and both write to the same table. A guard in each
 * batch keeps the rules.
 */
export function indexesOf(collection: Collection): readonly Index[] {
  const { table, definition } = collection;
  const { indexes = [], unique = [], capacity = [], owned, readers = [] } = definition;
  const content = isContent(definition);
  // Every index of SQLite ends with the row's own number, which says who was first in one batch.
  const newest = content ? ["published_at", "id"] : ["created_at"];
  const waiting = waitingIn(collection, identifier(table));
  const value = (name: string) => valueOf(collection, name, identifier(table));
  const make = (columns: readonly string[], where?: string): Index => {
    // A requested createdAt and the implicit creation order name the same column.
    const plain = (text: string) => text.replaceAll(`${identifier(table)}.`, "");
    const rows = [...new Set(columns.map(plain))].join(", ");
    const text = `(${rows})${where === undefined ? "" : ` WHERE ${plain(where)}`}`;
    const name = `${table} ${text}`;
    return {
      name,
      table,
      sql: `CREATE INDEX IF NOT EXISTS ${identifier(name)} ON ${identifier(table)} ${text}`,
    };
  };
  const references = [...collection.fields.values()].filter(
    ({ field }) => field.kind === "reference" && !holdsMany(field),
  );
  const found = [...collection.fields.values()].filter(
    ({ field }) => field.kind === "privateLink" || field.kind === "slug",
  );
  const places = capacity.flatMap((rule) => {
    const fields = placeFields(rule);
    if (rule.during) fields.push(rule.during[1]);
    if (content) return fields.length ? [make(fields.map(value))] : [];
    // A collection-wide count can scan the active rows and read hold expiry in the same index.
    return [make(fields.length ? fields.map(value) : ["held_until"], "deleted_at IS NULL")];
  });
  const prices = [...collection.fields.values()].flatMap((stored) =>
    stored.field.kind === "price"
      ? stored.field.currencies.flatMap((currency) =>
          (["asc", "desc"] as const).map((direction) => {
            const amount = priceOrder(stored, currency, identifier(table), direction);
            return content
              ? make(["language", amount, "id"])
              : make([amount], "deleted_at IS NULL AND held_until IS NULL");
          }),
        )
      : [],
  );
  const wanted = [
    ...prices,
    content
      ? make(["language", ...newest])
      : make(newest, "deleted_at IS NULL AND held_until IS NULL"),
    ...indexes.map((names) =>
      make([...(content ? ["language"] : []), ...names.map(value), ...newest]),
    ),
    ...[...references, ...(content ? [] : found)].map(({ name }) =>
      make(name === collection.staffScope?.name ? [value(name), ...newest] : [value(name)]),
    ),
    ...unique.filter((names) => names.length).map((names) => make(names.map(value))),
    ...places,
    ...(owned ? [make(["account_id", ...newest])] : []),
    ...readers.map((name) => make([value(name), ...newest])),
    ...(content
      ? []
      : [
          make(["payment_id"], "payment_id IS NOT NULL"),
          make(["held_until"], "held_until IS NOT NULL AND deleted_at IS NULL"),
          make(["deleted_at"], "deleted_at IS NOT NULL"),
        ]),
    ...(waiting === undefined ? [] : [make(newest, waiting)]),
    // The nightly deleting goes through the oldest, also through those that staff deleted.
    ...(definition.retain === undefined ? [] : [make(["created_at", "id"])]),
  ];
  return [...new Map(wanted.map((index) => [index.name, index])).values()];
}
