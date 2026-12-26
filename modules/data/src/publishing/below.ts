import { Call, Database, Refusal, rowsOf, staffRefusal, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { published } from "../contract/published.ts";
import { Collections } from "../schema/collections.ts";
import { assignment, storedValue, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import { titlesOf } from "../titles/title.ts";
import type { Address, ChosenAddress } from "./addresses.ts";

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
 * Gives every page below these another address when they get one, also those that aren't online. The
 * addresses until now lead on.
 */
export const moveBelow = Effect.fnUntraced(function* (
  collection: Collection,
  addresses: readonly ChosenAddress[],
  now: number,
) {
  const { sql } = yield* Database;
  const moved = addresses
    .flatMap(({ was, ...one }) => (was === undefined || was === one.slug ? [] : [{ was, ...one }]))
    // The deepest first, or it would look for its pages where those above it have taken them.
    .toSorted((one, other) => other.was.length - one.was.length);
  for (const { key, language, was, slug, field } of moved) {
    const below = yield* readBelow(sql`
      SELECT a.entry, a.slug FROM pakshi_addresses a
      WHERE a.collection = ${collection.name} AND a.key = ${key} AND a.language = ${language}
        AND a.slug >= ${`${was}/`} AND a.slug < ${`${was}0`}
        AND NOT EXISTS (SELECT 1 FROM pakshi_addresses n
          WHERE n.collection = a.collection AND n.entry = a.entry AND n.key = a.key
            AND n.language = a.language AND n.since > a.since)`);
    if (!below.length) continue;
    const next = below.map((one) => ({
      entry: one.entry,
      slug: `${slug}${one.slug.slice(was.length)}`,
    }));
    yield* takeAll(collection, { key, language, field }, next, now);
    const stored = collection.fields.get(field);
    if (!stored) continue;
    const given = JSON.stringify(next);
    const table = identifier(collection.table);
    const slugOf = `(SELECT value ->> 'slug' FROM json_each(?) WHERE value ->> 'entry' = ${table}.id)`;
    yield* sql.unsafe(
      `UPDATE ${table} SET ${assignment(stored, slugOf)}
        WHERE id IN (SELECT value ->> 'entry' FROM json_each(?)) AND ? IN ('', language)
          AND ${storedValue(stored, table)} >= ?
          AND ${storedValue(stored, table)} < ?`,
      [given, given, language, `${was}/`, `${was}0`],
    );
    yield* tell(published, "changed", {
      entries: next.map(({ entry }) => ({ collection: collection.name, id: entry })),
    });
  }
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
