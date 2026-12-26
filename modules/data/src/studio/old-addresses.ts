import { permissionOn } from "@repo/definition";
import {
  isNeverOld,
  oldPathOf,
  pathOnSite,
  readPlace,
  withoutQuery,
} from "@repo/definition/values";
import {
  Call,
  checkLimit,
  Database,
  mayDo,
  readPage,
  type ReadThing,
  rowsOf,
  Site,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { type EntryName, findContent, findEntry } from "../publishing/draft.ts";
import { findOldPath } from "../reading/moved.ts";
import { findPageAt } from "../reading/page-at.ts";
import { pathOf, type PublishedIn } from "../reading/pages.ts";
import { addressesOf, parseAddresses, slugsInPath } from "../reading/rows.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { titlesOf } from "../titles/title.ts";
import { contentFor } from "./content-rights.ts";

type Asked = StaffInput<"old_addresses.list">;

const needsPublish = () => staffRefusal("not_allowed", forStaff.said("oldAddress.needsPublish"));
const refuse = (says: Parameters<typeof staffRefusal>[1], field: "path" | "to") =>
  staffRefusal("invalid", says, { fields: [field] });

const readPublished = rowsOf(Schema.Struct({ id: Schema.String, addresses: Schema.String }));

/** The addresses of the pages of some entries, in every language in which they are online. */
const readPaths = Effect.fnUntraced(function* (entries: readonly EntryName[]) {
  const { sql } = yield* Database;
  const collections = yield* (yield* Collections).all;
  const known = new Map<string, readonly PublishedIn[]>();
  for (const [name, all] of Map.groupBy(entries, ({ collection }) => collection)) {
    const collection = collections.get(name);
    if (collection?.definition.path === undefined) continue;
    const rows = yield* readPublished(
      sql.unsafe(
        `SELECT e.id, ${addressesOf(collection, "e")} AS addresses
          FROM (SELECT value AS id FROM json_each(?)) e`,
        [JSON.stringify([...new Set(all.map(({ id }) => id))])],
      ),
    );
    for (const { id, addresses } of rows)
      known.set(JSON.stringify([name, id]), parseAddresses(addresses));
  }
  return ({ collection, id }: EntryName): readonly PublishedIn[] =>
    known.get(JSON.stringify([collection, id])) ?? [];
});

const Kept = Schema.Struct({
  path: Schema.String,
  collection: Schema.NullOr(Schema.String),
  entry: Schema.NullOr(Schema.String),
  language: Schema.NullOr(Schema.String),
  goes_to: Schema.NullOr(Schema.String),
  made_at: Schema.Int,
  made_by: Schema.NullOr(Schema.String),
});
const Changed = Schema.Struct({
  collection: Schema.String,
  key: Schema.String,
  entry: Schema.String,
  language: Schema.String,
  slug: Schema.String,
  since: Schema.Int,
});

/** The page of a list, of rows that lead to something. */
const readRows = Effect.fnUntraced(
  function* (
    { search, limit, cursor, total, show }: Asked,
    theirs: readonly string[],
    /** All that the site has, for whoever also sees what leads to something else. */
    names: readonly string[] | null,
  ) {
    const page = { limit: yield* checkLimit(limit), cursor, total };
    const words = search?.trim() ?? "";
    const list = ["old_addresses", show, words, theirs];
    const seen = JSON.stringify(theirs);
    const gone = names && JSON.stringify(names);
    const has = (column: string) => `(? = '' OR instr(lower(${column}), lower(?)))`;
    if (show === "changed") {
      const found = yield* readPage<object>({
        ...page,
        list,
        columns: "a.collection, a.key, a.entry, a.language, a.slug, a.since",
        from: "pakshi_addresses a",
        where: {
          text: `a.collection IN (SELECT value FROM json_each(?)) AND ${has("a.slug")}
          AND EXISTS (SELECT 1 FROM pakshi_addresses n WHERE n.collection = a.collection
            AND n.entry = a.entry AND n.key = a.key AND n.language = a.language
            AND n.since > a.since)`,
          values: [seen, words, words],
        },
        order: [
          { value: "a.since", is: "number", direction: "desc" },
          {
            value: "json_array(a.collection, a.key, a.language, a.slug)",
            is: "text",
            direction: "asc",
          },
        ],
      });
      const rows = yield* Schema.decodeUnknownEffect(Schema.Array(Changed))(found.rows);
      return { ...found, rows: rows.map((row) => ({ kind: "changed" as const, ...row })) };
    }
    const found = yield* readPage<object>({
      ...page,
      list,
      columns: "o.path, o.collection, o.entry, o.language, o.goes_to, o.made_at, o.made_by",
      from: "pakshi_old_paths o",
      where: {
        text: `o.is_staffs = ${Number(show === "staff")} AND NOT o.is_given_up
        AND (o.collection IS NULL OR o.collection IN (SELECT value FROM json_each(?))
          OR (? IS NOT NULL AND o.collection NOT IN (SELECT value FROM json_each(?))))
        AND (${has("o.path")} OR ${has("coalesce(o.goes_to, '')")})`,
        values: [seen, gone, gone, words, words, words, words],
      },
      order: [
        { value: "o.made_at", is: "number", direction: "desc" },
        { value: "o.path", is: "text", direction: "asc" },
      ],
    });
    const rows = yield* Schema.decodeUnknownEffect(Schema.Array(Kept))(found.rows);
    return { ...found, rows: rows.map((row) => ({ kind: "kept" as const, ...row })) };
  },
  Effect.catchTag("SchemaError", Effect.die),
);

export const listOldAddresses = Effect.fn("old_addresses.list")(function* (input: Asked) {
  const { names, theirs } = yield* contentFor("read");
  if (!theirs.length)
    return yield* staffRefusal("not_allowed", forStaff.said("oldAddress.notYours"));
  const { theirs: published } = yield* contentFor("publish");
  const { staff, release } = yield* Call;
  const { languages } = release.definition;
  const mayPublishAll = mayDo(staff, "website.publish");
  const all = yield* (yield* Collections).all;
  const withPages = theirs.filter((name) => all.get(name)?.definition.path !== undefined);
  const { rows, nextCursor, total, seen } = yield* readRows(
    input,
    input.show === "changed" ? withPages : theirs,
    mayPublishAll ? names : null,
  );
  const entries = rows.flatMap(({ collection, entry }) =>
    collection !== null && entry !== null ? [{ collection, id: entry }] : [],
  );
  const pathsOf = yield* readPaths(entries);
  const titles = yield* titlesOf(
    yield* (yield* Collections).forStaff,
    entries.map(({ collection, id }) => ({ to: collection, id })),
    languages[0],
  );
  const pageOf = (collection: string, id: string, language: string) => {
    const known = all.get(collection);
    const paths = pathsOf({ collection, id });
    const found = paths.find(([one]) => one === language) ?? paths[0];
    return {
      collection,
      id,
      language,
      title: titles.find((one) => one.collection === collection && one.id === id)?.title ?? "",
      path: known && found ? pathOf(known, found) : null,
    };
  };

  const items = rows.map((row) => {
    if (row.kind === "changed") {
      const { collection, entry: id, language, slug } = row;
      const known = all.get(collection);
      const field = [...(known?.fields.values() ?? [])].find(({ key }) => key === row.key)?.name;
      const shown = language || languages[0];
      const now = pathsOf({ collection, id });
      const current = now.find(([one]) => one === shown) ?? now[0];
      return {
        path: known && field ? pathWith(known, shown, current, field, slug) : slug,
        leadsTo: pageOf(collection, id, shown),
        at: row.since,
        by: null,
        own: field ? { collection, id, field, language: language || null, slug } : null,
        canChange: published.includes(collection) && field !== undefined,
      };
    }
    const { path, collection, entry, language, goes_to: address } = row;
    const isGone = collection !== null && !names.includes(collection);
    return {
      path,
      leadsTo: isGone
        ? null
        : collection !== null && entry !== null
          ? pageOf(collection, entry, language ?? languages[0])
          : { address: address ?? "/" },
      at: row.made_at,
      by: row.made_by,
      own: null,
      canChange: isGone
        ? mayPublishAll
        : collection === null
          ? published.length > 0
          : published.includes(collection),
    };
  });
  return { items, nextCursor, total, seen };
});

/** Where the page was with this slug, and with the others that it has now. */
function pathWith(
  collection: Collection,
  language: string,
  now: PublishedIn | undefined,
  field: string,
  slug: string,
) {
  const [, ...current] = now ?? [language];
  const slugs = slugsInPath(collection).map((name, at) => (name === field ? slug : current[at]));
  return slugs.some((one) => one === undefined)
    ? slug
    : pathOf(collection, [language, ...slugs.flatMap((one) => one ?? [])]);
}

/** What stands behind the domain. Every page of the old website had one, but for the first. */
const readPath = Effect.fnUntraced(function* (written: string) {
  const place = readPlace(written);
  const path = place === null ? "/" : oldPathOf(place);
  if (withoutQuery(path) === "/") return yield* refuse(forStaff.said("oldAddress.path"), "path");
  if (isNeverOld(path)) return yield* refuse(forStaff.said("oldAddress.reserved"), "path");
  return path;
});

/**
 * Whoever may publish what it leads to, or anything if it leads to no entry. What the site doesn't
 * have any more belongs to nobody, so it takes somebody who may publish all of the website.
 */
const checkRight = Effect.fnUntraced(function* (collection: string | null) {
  const { staff } = yield* Call;
  const { names, theirs } = yield* contentFor("publish");
  const isTheirs =
    collection === null
      ? theirs.length > 0
      : names.includes(collection)
        ? theirs.includes(collection)
        : mayDo(staff, "website.publish");
  if (!isTheirs) return yield* needsPublish();
});

const readExactly = rowsOf(
  Schema.Struct({
    collection: Schema.NullOr(Schema.String),
    entry: Schema.NullOr(Schema.String),
    goes_to: Schema.NullOr(Schema.String),
    is_imported: Schema.BooleanFromBit,
  }),
);

/** This one, and not another that a visitor would follow with it. */
const findExactly = Effect.fnUntraced(function* (path: string) {
  const { sql } = yield* Database;
  const [found] = yield* readExactly(sql`
    SELECT collection, entry, goes_to, is_imported FROM pakshi_old_paths
    WHERE path = ${path} AND NOT is_given_up`);
  return found;
});

/** Takes one away for staff. What an import brought is remembered, or the next one would bring it back. */
const giveUp = Effect.fnUntraced(function* (path: string) {
  const { sql } = yield* Database;
  yield* sql`UPDATE pakshi_old_paths SET is_staffs = 1, is_given_up = 1
    WHERE path = ${path} AND is_imported`;
  yield* sql`DELETE FROM pakshi_old_paths WHERE path = ${path} AND NOT is_imported`;
});

/** Where an address outside of the entries leads, without the site's own domain. */
const readTarget = Effect.fnUntraced(function* (written: string, path: string) {
  const place = readPlace(written);
  if (place === null) return yield* refuse(forStaff.said("oldAddress.to"), "to");
  const here = pathOnSite(place, (yield* Site).address);
  if (here === null) return place;
  const next = oldPathOf(here);
  if ((yield* findOldPath(here)) || [next, withoutQuery(next)].includes(path))
    return yield* refuse(forStaff.said("oldAddress.chain"), "to");
  return here;
});

export const saveOldAddress = Effect.fn("old_addresses.save")(function* ({
  path: written,
  was,
  to,
}: StaffInput<"old_addresses.save">) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const isEntry = "id" in to;
  yield* checkRight(isEntry ? to.collection : null);
  const path = yield* readPath(written);
  if (was !== null) {
    const before = yield* findExactly(was);
    if (!before) return yield* staffRefusal("not_found", forStaff.said("oldAddress.gone"));
    yield* checkRight(before.collection);
  }
  if (path !== was && (yield* findExactly(path)))
    return yield* staffRefusal("duplicate", forStaff.said("oldAddress.taken"), {
      fields: ["path"],
    });
  if (yield* findPageAt(path))
    return yield* staffRefusal("duplicate", forStaff.said("oldAddress.isPage"), {
      fields: ["path"],
    });
  if (isEntry) {
    const collection = yield* findContent(to.collection);
    if (collection.definition.path === undefined)
      return yield* refuse(forStaff.said("oldAddress.noPage"), "to");
    if (collection.definition.made !== "single") yield* findEntry(to);
  }
  // Before the new target is looked at, because the former one leads nowhere any more.
  if (was !== null) yield* giveUp(was);
  const address = isEntry ? null : yield* readTarget(to.address, path);
  const [collection, entry, language] = isEntry
    ? [to.collection, to.id, to.language]
    : [null, null, null];
  yield* sql`INSERT INTO pakshi_old_paths
      (path, collection, entry, language, goes_to, made_at, made_by, is_staffs)
    VALUES (${path}, ${collection}, ${entry}, ${language}, ${address},
      ${yield* Clock.currentTimeMillis}, ${staff?.name ?? null}, 1)
    ON CONFLICT (path) DO UPDATE SET collection = excluded.collection, entry = excluded.entry,
      language = excluded.language, goes_to = excluded.goes_to, made_at = excluded.made_at,
      made_by = excluded.made_by, is_staffs = 1, is_given_up = 0`;
  return { path };
}, transaction);

export const deleteOldAddress = Effect.fn("old_addresses.delete")(function* ({
  path,
}: StaffInput<"old_addresses.delete">) {
  const kept = yield* findExactly(path);
  if (!kept) return yield* staffRefusal("not_found", forStaff.said("oldAddress.gone"));
  yield* checkRight(kept.collection);
  yield* giveUp(path);
  return null;
}, transaction);

const readInput = Schema.decodeUnknownOption(
  Schema.Struct({ path: Schema.String, was: Schema.optionalKey(Schema.NullOr(Schema.String)) }),
);

/** For the activity log. What it leads to can be a page that not everybody may read. */
export const oldAddressThing: ReadThing<Database | Collections> = Effect.fnUntraced(
  function* (input) {
    const asked = Option.getOrUndefined(readInput(input));
    if (!asked) return null;
    const { staff, release } = yield* Call;
    const written = yield* Effect.option(readPath(asked.path));
    const path = Option.getOrElse(written, () => asked.path);
    const kept =
      (yield* findExactly(path)) ?? (asked.was ? yield* findExactly(asked.was) : undefined);
    if (!kept) return null;
    const { collection, entry, goes_to: address } = kept;
    const [found] =
      collection !== null && entry !== null
        ? yield* titlesOf(
            yield* (yield* Collections).forStaff,
            [{ to: collection, id: entry }],
            release.definition.languages[0],
          )
        : [];
    const isSeen = collection === null || mayDo(staff, permissionOn(collection, "read"));
    return {
      kind: "old_address",
      id: path,
      name: path,
      fields: {
        to: {
          label: forStaff.said("log.leadsTo"),
          value: address ?? (isSeen ? (found?.title ?? null) : null),
        },
      },
      ...(collection !== null && { needs: permissionOn(collection, "read") }),
    };
  },
);
