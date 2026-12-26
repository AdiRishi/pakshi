import { oldPathOf, withoutQuery } from "@repo/definition/values";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { EntryName } from "../publishing/draft.ts";
import { Collections } from "../schema/collections.ts";
import { findPageAt } from "./page-at.ts";
import { pathOf } from "./pages.ts";
import { Addresses, addressesOf } from "./rows.ts";

const readOldPaths = rowsOf(
  Schema.Struct({
    path: Schema.String,
    collection: Schema.NullOr(Schema.String),
    entry: Schema.NullOr(Schema.String),
    language: Schema.NullOr(Schema.String),
    goes_to: Schema.NullOr(Schema.String),
  }),
);
const readAddresses = rowsOf(Schema.Struct({ addresses: Addresses }));

/**
 * The old address that a visitor follows with this one. One that has a query of its own, such as
 * "/index.php?id=7", is only that. Any other is found whatever stands after the `?`.
 */
export const findOldPath = Effect.fnUntraced(function* (address: string) {
  const { sql } = yield* Database;
  const whole = oldPathOf(address);
  const [found] = yield* readOldPaths(sql`
    SELECT path, collection, entry, language, goes_to FROM pakshi_old_paths
    WHERE path IN (${whole}, ${withoutQuery(whole)}) AND NOT is_given_up
    ORDER BY path = ${whole} DESC LIMIT 1`);
  return found;
});

/** The address of a page now, if possible in this language. `null` while it isn't online. */
const addressOf = Effect.fnUntraced(function* (page: EntryName, wanted: string | null) {
  const { sql } = yield* Database;
  const collection = (yield* (yield* Collections).all).get(page.collection);
  if (!collection) return null;
  const [row] = yield* readAddresses(
    sql.unsafe(`SELECT ${addressesOf(collection, "e")} AS addresses FROM (SELECT ? AS id) e`, [
      page.id,
    ]),
  );
  const published = row?.addresses ?? [];
  const address = published.find(([language]) => language === wanted) ?? published[0];
  return address ? pathOf(collection, address) : null;
});

/** Where an address leads that has no page, such as an old one or that of a page in capitals. */
export const findMoved = Effect.fn("data.findMoved")(function* ({
  path,
}: {
  readonly path: string;
}) {
  const old = yield* findOldPath(path);
  if (old) {
    const { goes_to: address, collection, entry: id, language } = old;
    if (address !== null) return address;
    return collection && id ? yield* addressOf({ collection, id }, language) : null;
  }
  const { pathname, search } = new URL(path, "https://site");
  const page = yield* findPageAt(oldPathOf(path));
  const address = page ? yield* addressOf(page, page.language) : null;
  // The site has no route for it, so leading there would go on for ever.
  if (address === null || new URL(address, "https://site").pathname === pathname) return null;
  return `${address}${search}`;
});
