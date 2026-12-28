import { wordsKeyOf } from "@repo/definition";
import { Files } from "@repo/files";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { collectionOf, tableOf } from "./layout.ts";

/** For `json_patch`, which takes out what is `null` in it. A function takes few arguments, and it is one. */
export const withoutKeys = (keys: readonly string[]) =>
  JSON.stringify(Object.fromEntries(keys.map((key) => [key, null])));

/** Some JSON with an object for each language, in all of which `?1` is taken out. */
const inEachLanguage = (languages: string) =>
  `(SELECT json_group_object(l.key, json_patch(l.value, ?1)) FROM json_each(${languages}) l)`;
const without = (
  draft: string,
) => `json_set(${draft}, '$.shared', json_patch(${draft} -> '$.shared', ?1),
  '$.languages', json(${inEachLanguage(`${draft}, '$.languages'`)}))`;

const isIn = (list: string) => `IN (SELECT value FROM json_each(pakshi_entries.${list}))`;
/**
 * The draft gets another hash, and what visitors see is still the same. So where the two were equal,
 * `null` says that they are. If one language has no change, none has one in what all share.
 */
export const liveAfterRemoval = `(SELECT json_group_object(l.key, json_array(
    iif(EXISTS (SELECT 1 FROM json_each(pakshi_entries.live) o WHERE NOT o.key ${isIn("changed")}),
      NULL, l.value ->> 0),
    iif(l.key ${isIn("rewritten")}, l.value ->> 1, NULL)))
  FROM json_each(pakshi_entries.live) l)`;

/** The texts of a version under the keys that go, or under the others. */
const textsOf = (which: "IN" | "NOT IN") => {
  const where = `v.value IS NOT NULL AND v.key ${which} (SELECT value FROM json_each(?3))`;
  return `(SELECT v.value FROM json_each(draft, '$.shared') v WHERE ${where}
    UNION ALL SELECT v.value FROM json_each(draft, '$.languages') l, json_each(l.value) v
      WHERE ${where})`;
};

/** Takes values out of everything that has them beside the table: drafts, versions, addresses, files. */
export const dropCopies = Effect.fnUntraced(function* (
  table: string,
  dropped: readonly string[],
  parents: readonly string[] = [],
) {
  const keys = dropped.flatMap((key) => [key, wordsKeyOf(key)]);
  const { sql } = yield* Database;
  const files = yield* Files;
  const { name, isContent, isApproved } = collectionOf(table);
  if (!isContent) {
    const suffix = isApproved ? "/approved/" : "/";
    const owners = [];
    if (keys.length) {
      const records = tableOf(name, { made: "records" });
      owners.push(sql<object>`SELECT e.id || ${suffix} || k.value AS owner, '' AS names
        FROM ${sql(records)} e, json_each(${JSON.stringify(keys)}) k`);
    }
    if (parents.length) {
      owners.push(sql<object>`SELECT e.id || ${suffix} || k.key AS owner, k.value AS names
        FROM ${sql(table)} e, json_each(e.more) k
        WHERE k.key IN (SELECT value FROM json_each(${JSON.stringify(parents)}))`);
    }
    return owners.map((rows) => files.forgetUnnamed(name, rows));
  }
  const owners = sql<object>`
        SELECT id || '/draft' AS owner, draft AS names FROM pakshi_entries
          WHERE collection = ${name}
        UNION ALL SELECT id || '/planned', planned FROM pakshi_entries
          WHERE collection = ${name} AND planned IS NOT NULL
        UNION ALL SELECT entry || '/online', group_concat(draft) FROM pakshi_versions
          WHERE collection = ${name} AND (entry, number) IN (
            SELECT v.entry, max(v.number) FROM pakshi_versions v, json_each(v.languages) l
            WHERE v.collection = ${name} AND v.published_at IS NOT NULL GROUP BY v.entry, l.value)
          GROUP BY entry
        UNION ALL SELECT entry || '/version/' || id, draft FROM pakshi_versions
          WHERE collection = ${name}`;
  const letGo = files.forgetUnnamed(name, owners);
  if (!dropped.length) return [letGo];
  const patch = withoutKeys(keys);
  const gone = JSON.stringify(keys);
  return [
    sql.unsafe<object>(
      `UPDATE pakshi_entries SET draft = ${without("draft")}, summary = ${inEachLanguage("summary")}, folded = ${inEachLanguage("folded")},
        planned = iif(planned IS NULL, NULL, ${without("planned")}),
        live = ${liveAfterRemoval} WHERE collection = ?2`,
      [patch, name],
    ),
    // The title of a version is a copy of one of its texts.
    sql.unsafe<object>(
      `UPDATE pakshi_versions SET draft = ${without("draft")}, title = iif(title IN ${textsOf("IN")}
        AND title NOT IN ${textsOf("NOT IN")}, '', title) WHERE collection = ?2`,
      [patch, name, gone],
    ),
    sql`DELETE FROM pakshi_addresses WHERE collection = ${name}
      AND key IN (SELECT value FROM json_each(${gone}))`,
    letGo,
  ];
});
