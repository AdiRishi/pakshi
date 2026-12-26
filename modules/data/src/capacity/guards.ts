import { literal } from "../schema/text.ts";
import { isDuring, type Capacity } from "./rules.ts";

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

/**
 * The records of `me` that this batch gave another place, or that take more or less there now. Every
 * other change, such as a new status, leaves the places alone and needs no counting.
 */
function moved({ table, rule, place, takes }: Capacity, collection: string) {
  const { during = [], counts, where = {} } = rule;
  const amounts = counts === undefined ? [] : [counts];
  // Only something new has an ID that changed.
  const fields = ["id", ...place, ...during, ...amounts, ...Object.keys(where)];
  return `${table} me WHERE me.id IN (SELECT t.id FROM pakshi_touched t
      WHERE t.collection = ${literal(collection)} AND t.change = 'saved' AND EXISTS (
        SELECT 1 FROM json_each(t.fields) WHERE value IN (${fields.map(literal).join(", ")})))
    AND ${takes("me")}`;
}

/** Finds a changed record at a place that is over its limit, and that the batch made fuller. */
export function overfull(capacity: Capacity, collection: string) {
  const { name, table, rule, place, value, takes, amount, most } = capacity;
  const [starts, ends] = rule.during ?? [];
  const samePlace = place.map((field) => `${value(field, "e")} = ${value(field, "me")}`);
  const total = (tests: readonly string[]) =>
    `(SELECT coalesce(sum(${amount("e")}), 0) FROM ${table} e
      WHERE ${[...tests, takes("e")].map((test) => `(${test})`).join(" AND ")})`;

  const now = total([...samePlace, ...(rule.during ? [isDuring(capacity, "e")] : [])]);
  // These few are found by their ID, whatever else SQLite could look them up by.
  const changed = total([
    `e.id IN (SELECT id FROM pakshi_touched WHERE collection = ${literal(collection)})`,
    ...place.map((field) => `+${value(field, "e")} = ${value(field, "me")}`),
    ...(starts && ends
      ? [`+${value(starts, "e")} <= moments.at AND +${value(ends, "e")} > moments.at`]
      : []),
  ]);
  const before = `(SELECT coalesce(sum(b.amount), 0) FROM pakshi_places_before b
    WHERE b.rule = ${literal(name)} AND b.place = ${placeKey(capacity, "me")}
      AND ${starts ? "b.starts <= moments.at AND b.ends > moments.at" : "1"})`;
  const tooMuch = `${changed} > ${before} AND ${now} > ${most("me")}`;
  const from = `SELECT 1 FROM ${moved(capacity, collection)}`;
  if (!starts || !ends) return `${from} AND ${tooMuch}`;

  const inside = (moment: string) =>
    `${moment} > ${value(starts, "me")} AND ${moment} < ${value(ends, "me")}`;
  const sameStart = [...samePlace, takes("e"), inside(value(starts, "e"))];
  return `${from} AND EXISTS (SELECT 1 FROM (
      SELECT ${value(starts, "me")} AS at
      UNION SELECT ${value(starts, "e")} FROM ${table} e
        WHERE ${sameStart.map((test) => `(${test})`).join(" AND ")}
      UNION SELECT b.ends FROM pakshi_places_before b WHERE b.rule = ${literal(name)}
        AND b.place = ${placeKey(capacity, "me")} AND ${inside("b.ends")}
    ) moments WHERE ${tooMuch})`;
}

/** Finds a changed record that takes nothing, which is always a mistake. */
export function takesNothing(capacity: Capacity, collection: string) {
  const { rule, value, amount } = capacity;
  const [starts, ends] = rule.during ?? [];
  const tests = [
    ...(starts && ends ? [`${value(starts, "me")} >= ${value(ends, "me")}`] : []),
    ...(rule.counts === undefined ? [] : [`${amount("me")} < 1`]),
  ];
  if (!tests.length) return undefined;
  return `SELECT 1 FROM ${moved(capacity, collection)} AND (${tests.join(" OR ")})`;
}
