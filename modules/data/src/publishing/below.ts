import { foldText, labelOf, permissionOn } from "@repo/definition";
import { Call, Database, mayDo, Refusal, rowsOf, staffRefusal, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { published } from "../contract/published.ts";
import { findMeeting } from "../reading/page-at.ts";
import { Collections } from "../schema/collections.ts";
import { assignment, storedValue, type Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import { titlesOf } from "../titles/title.ts";
import type { Address, ChosenAddress } from "./addresses.ts";
import { listAddresses } from "./free-address.ts";

/** Refuses a page below itself, and one below a page that has no address to begin with. */
export const checkAbove = Effect.fnUntraced(function* (
  { name, fields }: Collection,
  addresses: readonly ChosenAddress[],
) {
  const found = addresses.find(({ wrong }) => wrong);
  if (!found?.wrong) return;
  const { field, language, wrong } = found;
  const slug = fields.get(field)?.field;
  const under = slug?.kind === "slug" ? (slug.under ?? field) : field;
  const about = { collection: name, fields: [under] };
  if (wrong.why === "itself")
    return yield* staffRefusal("invalid", forStaff.said("address.itself"), about);
  const [first] = (yield* Call).release.definition.languages;
  const collections = yield* (yield* Collections).forStaff;
  const [above] = yield* titlesOf(collections, [{ to: name, id: wrong.above }], first);
  return yield* staffRefusal(
    "invalid",
    forStaff.said("address.above", {
      title: above?.title ?? "",
      language: { languages: [language || first] },
    }),
    about,
  );
});

const readBelow = rowsOf(Schema.Struct({ entry: Schema.String, slug: Schema.String }));

/**
 * The pages that are below an address now, at any depth, also those that aren't online. By itself,
 * SQLite would go through all addresses of the language again for each of them.
 */
const pagesBelow = Effect.fnUntraced(function* (
  collection: string,
  { key, language, slug }: Pick<Address, "key" | "language" | "slug">,
) {
  const { sql } = yield* Database;
  return yield* readBelow(sql`
    SELECT a.entry, a.slug FROM pakshi_addresses a
    WHERE a.collection = ${collection} AND a.key = ${key} AND a.language = ${language}
      AND a.slug >= ${`${slug}/`} AND a.slug < ${`${slug}0`}
      AND NOT EXISTS (SELECT 1 FROM pakshi_addresses n INDEXED BY pakshi_addresses_entry
        WHERE n.collection = a.collection AND n.entry = a.entry AND n.key = a.key
          AND n.language = a.language AND n.since > a.since)`);
});

/** Those of these addresses that change. */
const movedIn = (addresses: readonly ChosenAddress[]) =>
  addresses.flatMap(({ was, ...one }) =>
    was === undefined || was === one.slug ? [] : [{ was, ...one }],
  );

/**
 * Gives every page below these another address when they get one, also those that aren't online. The
 * addresses until now lead on. It gives the IDs of all that moved.
 */
const moveBelow = Effect.fnUntraced(function* (
  collection: Collection,
  addresses: readonly ChosenAddress[],
  now: number,
) {
  const { sql } = yield* Database;
  const all = new Set<string>();
  // The deepest first, or it would look for its pages where those above it have taken them.
  const moved = movedIn(addresses).toSorted((one, other) => other.was.length - one.was.length);
  for (const { entry, key, language, was, slug, field } of moved) {
    const below = yield* pagesBelow(collection.name, { key, language, slug: was });
    const next = below.map((one) => ({
      entry: one.entry,
      slug: `${slug}${one.slug.slice(was.length)}`,
    }));
    if (next.length) yield* takeAll(collection, { key, language, field }, next, now);
    const stored = collection.fields.get(field);
    if (!stored) continue;
    // The page itself is among them in a language that isn't published now.
    const table = identifier(collection.table);
    const old = storedValue(stored, table);
    const path = literal(`$."${key}"`);
    // The folded prefix can have a different length, as in "straße" and "strasse".
    yield* sql.unsafe(
      `UPDATE ${table} SET ${assignment(stored, `? || substr(${old}, length(?) + 1)`)},
        folded = json_set(folded, ${path}, ? || substr(folded ->> ${path}, length(?) + 1))
        WHERE ? IN ('', language) AND (${old} = ? AND id = ? OR ${old} >= ? AND ${old} < ?)`,
      [slug, was, foldText(slug), foldText(was), language, was, entry, `${was}/`, `${was}0`],
    );
    for (const one of below) all.add(one.entry);
  }
  if (all.size)
    yield* tell(published, "changed", {
      entries: [...all].map((id) => ({ collection: collection.name, id })),
    });
  return [...all];
});

/** Moves what is below these pages, and refuses an address that a page of another kind has. */
export const settle = Effect.fnUntraced(function* (
  collection: Collection,
  ids: readonly string[],
  addresses: readonly ChosenAddress[],
  now: number,
) {
  const moved = yield* moveBelow(collection, addresses, now);
  const other = yield* findMeeting(collection, [...ids, ...moved]);
  if (!other) return;
  const { staff, release } = yield* Call;
  const [first] = release.definition.languages;
  const collections = yield* (yield* Collections).forStaff;
  const definition = collections.get(other.collection)?.definition;
  const [found] = mayDo(staff, permissionOn(other.collection, "read"))
    ? yield* titlesOf(collections, [{ to: other.collection, id: other.id }], first)
    : [];
  const label = labelOf(other.collection, definition ?? {});
  const [slug] = [...collection.fields.values()].filter(({ field }) => field.kind === "slug");
  return yield* staffRefusal(
    "in_use",
    forStaff.said("address.met", {
      path: other.path,
      title: (definition?.made === "single" ? undefined : found?.title) || label,
      collection: label,
    }),
    { collection: collection.name, fields: slug ? [slug.name] : [] },
  );
});

/** What moving to these addresses changes for others, in the words of whoever publishes it. */
export const sayMoves = Effect.fnUntraced(function* (
  collection: Collection,
  addresses: readonly ChosenAddress[],
  chosen: readonly string[],
) {
  const moved = movedIn(addresses);
  const below = yield* Effect.forEach(moved, ({ key, language, was }) =>
    pagesBelow(collection.name, { key, language, slug: was }),
  );
  const count = new Set(below.flat().map(({ entry }) => entry)).size;
  const others = moved.flatMap(({ language }) =>
    language && !chosen.includes(language) ? [language] : [],
  );
  return [
    ...(others.length
      ? [forStaff.said("move.languages", { languages: { languages: others } })]
      : []),
    ...(count ? [forStaff.said("move.below", { count })] : []),
  ];
});

const readTaken = rowsOf(Schema.Struct({ slug: Schema.String }));

const takeAll = Effect.fnUntraced(function* (
  { name }: Collection,
  { key, language, field }: Pick<Address, "key" | "language" | "field">,
  next: readonly Pick<Address, "entry" | "slug">[],
  now: number,
) {
  const { sql } = yield* Database;
  const given = JSON.stringify(next);
  const [taken] = yield* readTaken(sql`
    SELECT a.slug FROM json_each(${given}) w CROSS JOIN pakshi_addresses a
      ON a.collection = ${name} AND a.key = ${key} AND a.slug = w.value ->> 'slug'
        AND (a.language IN ('', ${language}) OR ${language} = '')
        AND a.entry <> w.value ->> 'entry' LIMIT 1`);
  if (taken)
    return yield* new Refusal({
      code: "duplicate",
      message: `Another entry of ${name} has the address "${taken.slug}", or had it before, and a page below this one would get it.`,
      fix: `Choose another ${field}.`,
      says: forStaff.said("address.takenBelow", { slug: taken.slug }),
      collection: name,
      fields: [field],
    });
  yield* sql`INSERT INTO pakshi_addresses (collection, key, language, slug, entry, since)
    SELECT ${name}, ${key}, ${language}, w.value ->> 'slug', w.value ->> 'entry',
      max(${now}, (SELECT max(since) + 1 FROM pakshi_addresses
        WHERE collection = ${name} AND entry = w.value ->> 'entry'))
    FROM json_each(${given}) w WHERE true
    ON CONFLICT DO UPDATE SET since = excluded.since WHERE entry = excluded.entry`;
});

/** Where an entry stands among the pages above and below it. `null` if its collection has no such pages. */
export const readTree = Effect.fnUntraced(function* (collection: Collection, id: string) {
  const { sql } = yield* Database;
  const nested = [...collection.fields.values()].find(
    ({ field }) => field.kind === "slug" && field.under !== undefined,
  );
  if (!nested) return null;
  const { key } = nested;
  const own = (yield* listAddresses(collection, id)).flatMap(({ field, isCurrent, ...one }) =>
    field === nested.name && isCurrent ? [{ ...one, key, language: one.language ?? "" }] : [],
  );
  const below = yield* Effect.forEach(own, (one) => pagesBelow(collection.name, one));
  const ids = [...new Set(below.flat().map(({ entry }) => entry))];
  const [first] = own;
  const above = first?.slug.slice(0, Math.max(first.slug.lastIndexOf("/"), 0));
  const [there] = yield* readPlace(sql`SELECT count(*) AS below,
      (SELECT entry FROM pakshi_addresses WHERE collection = ${collection.name} AND key = ${key}
        AND language = ${first?.language ?? ""} AND slug = ${above ?? ""}) AS above
    FROM pakshi_entries WHERE collection = ${collection.name} AND deleted_at IS NULL
      AND id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`);
  return there ?? null;
});
const readPlace = rowsOf(Schema.Struct({ below: Schema.Int, above: Schema.NullOr(Schema.String) }));
