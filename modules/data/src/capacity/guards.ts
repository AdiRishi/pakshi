import { literal } from "../schema/text.ts";
import type { Capacity } from "./rules.ts";

const placeKey = ({ place, value }: Capacity, alias: string) =>
  `json_array(${place.map((field) => value(field, alias)).join(", ")})`;

/**
 * Remembers what a record takes before a batch changes it. A change that takes no more than before
 * is always fine, also when staff have lowered the number since. `where` picks rows of `e`.
 */
export function rememberPlace(capacity: Capacity, where: string) {
  const { name, table, rule, value, takes, amount } = capacity;
  const [starts, ends] = rule.during ?? [];
  const moment = (field: string | undefined) => (field === undefined ? "NULL" : value(field, "e"));
  return `INSERT INTO pakshi_places_before (rule, id, place, starts, ends, amount)
    SELECT ${literal(name)}, e.id, ${placeKey(capacity, "e")}, ${moment(starts)}, ${moment(ends)},
      ${amount("e")}
    FROM ${table} e WHERE (${where}) AND ${takes("e")}
    ON CONFLICT DO NOTHING`;
}

/** Finds a changed record at a place that is over its limit, and that the batch made fuller. */
export function overfull(capacity: Capacity, collection: string) {
  const { name, table, rule, place, value, takes, amount, most } = capacity;
  const touched = `(SELECT id FROM pakshi_touched WHERE collection = ${literal(collection)})`;
  const samePlace = place.map((field) => `${value(field, "e")} = ${value(field, "me")}`);
  const [starts, ends] = rule.during ?? [];
  const isDuring = (from: string, until: string) => [
    `${from} <= moments.at`,
    `${until} > moments.at`,
  ];

  const now = (tests: readonly string[]) => {
    const at = starts && ends ? isDuring(value(starts, "e"), value(ends, "e")) : [];
    const all = [...samePlace, takes("e"), ...at, ...tests].map((test) => `(${test})`);
    return `(SELECT coalesce(sum(${amount("e")}), 0) FROM ${table} e WHERE ${all.join(" AND ")})`;
  };
  const at = starts ? isDuring("b.starts", "b.ends").join(" AND ") : "1";
  const before = `(SELECT coalesce(sum(b.amount), 0) FROM pakshi_places_before b
    WHERE b.rule = ${literal(name)} AND b.place = ${placeKey(capacity, "me")} AND ${at})`;
  const tooMuch = `${now([])} > ${most("me")} AND ${now([`e.id IN ${touched}`])} > ${before}`;
  const changed = `SELECT 1 FROM ${table} me WHERE me.id IN ${touched} AND ${takes("me")}`;
  if (!starts || !ends) return `${changed} AND ${tooMuch}`;

  const inside = (moment: string) =>
    `${moment} > ${value(starts, "me")} AND ${moment} < ${value(ends, "me")}`;
  const sameStart = [...samePlace, takes("e"), inside(value(starts, "e"))];
  return `${changed} AND EXISTS (SELECT 1 FROM (
      SELECT ${value(starts, "me")} AS at
      UNION SELECT ${value(starts, "e")} FROM ${table} e
        WHERE ${sameStart.map((test) => `(${test})`).join(" AND ")}
      UNION SELECT b.ends FROM pakshi_places_before b WHERE b.rule = ${literal(name)}
        AND b.place = ${placeKey(capacity, "me")} AND ${inside("b.ends")}
    ) moments WHERE ${tooMuch})`;
}

/** Finds a changed record that takes nothing, which is always a mistake. */
export function takesNothing({ table, rule, value, takes, amount }: Capacity, collection: string) {
  const [starts, ends] = rule.during ?? [];
  const tests = [
    ...(starts && ends ? [`${value(starts, "me")} >= ${value(ends, "me")}`] : []),
    ...(rule.counts === undefined ? [] : [`${amount("me")} < 1`]),
  ];
  if (!tests.length) return undefined;
  return `SELECT 1 FROM ${table} me WHERE ${takes("me")} AND (${tests.join(" OR ")})
    AND me.id IN (SELECT id FROM pakshi_touched WHERE collection = ${literal(collection)})`;
}
