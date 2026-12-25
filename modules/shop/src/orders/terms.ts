import { wordsOf } from "@repo/search/words";
import type { SqlClient } from "effect/sql/SqlClient";

/** Writes down what staff find an order by: its number, and the address and the name of its buyer. */
export function writeOrderTerms(
  sql: SqlClient,
  {
    id,
    number,
    email,
    name,
    language,
  }: {
    readonly id: string;
    readonly number: number | null;
    readonly email: string;
    readonly name: string;
    readonly language: string;
  },
) {
  const terms = new Set([String(number), email.toLowerCase(), ...wordsOf(name, language)]);
  return [
    sql<object>`DELETE FROM shop_order_terms WHERE order_id = ${id}`,
    sql<object>`INSERT INTO shop_order_terms (term, order_id)
      SELECT value, ${id} FROM json_each(${JSON.stringify([...terms])})`,
  ];
}
