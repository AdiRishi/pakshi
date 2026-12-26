import { inEnglish } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { Database, keepThingsOf, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { type orders, OrdersOfPerson } from "../contract/orders.ts";
import { hasStatus } from "../staff/list.ts";
import { forVisitors } from "../texts/index.ts";

const readCounts = rowsOf(OrdersOfPerson);

/** What the list of people says of each who has bought. One that was cancelled doesn't count. */
export const countForPeople = Effect.fnUntraced(function* ({
  people,
}: InputOf<typeof orders, "of_people">) {
  const { sql } = yield* Database;
  return yield* readCounts(sql`SELECT o.person_id AS person, count(*) AS orders,
      max(o.placed_at) AS last
    FROM json_each(${JSON.stringify(people)}) wanted
      JOIN shop_orders o ON o.person_id = wanted.value
    WHERE o.status = 'placed' GROUP BY o.person_id`);
});

/** By which staff narrow the list of people. */
export const buyers = Effect.succeed([
  {
    name: "buyers",
    needs: "orders.read" as const,
    ids: "SELECT person_id FROM shop_orders WHERE person_id IS NOT NULL AND status = 'placed'",
  },
]);

const stillOpen = forVisitors.said("account.order");

/**
 * Blanks whatever names the person on their orders, and what staff wrote about these goes with them. The
 * orders and their amounts stay, because the business has to account for them. While something is still
 * to be paid, sent or collected, nobody could do that without a name.
 */
export const eraseOrders = Effect.fnUntraced(function* ({ account }: { readonly account: string }) {
  const { sql, batch } = yield* Database;
  const [open] = yield* sql`SELECT 1 FROM shop_orders WHERE person_id = ${account}
    AND ${hasStatus(sql, "unpaid", "to_send", "part_sent", "to_collect", "ready")} LIMIT 1`;
  if (open)
    return yield* new Refusal({
      code: "in_use",
      message: inEnglish(stillOpen),
      says: stillOpen,
    });
  const theirs = sql<object>`SELECT id FROM shop_orders WHERE person_id = ${account}`;
  yield* batch([
    ...(yield* keepThingsOf(account, { kind: "order", ids: theirs })),
    sql`DELETE FROM shop_order_terms WHERE order_id IN (${theirs})
      AND term <> (SELECT CAST(number AS TEXT) FROM shop_orders o WHERE o.id = order_id)`,
    sql`UPDATE shop_order_lines SET note = '' WHERE order_id IN (${theirs})`,
    sql`UPDATE shop_orders SET name = NULL, email = NULL, phone = NULL, address = NULL,
      guest = NULL, account_id = NULL, person_id = NULL WHERE person_id = ${account}`,
    // If they still pay for one that they have begun, they are somebody new.
    sql`UPDATE shop_orders SET account_id = NULL WHERE account_id = ${account}`,
  ]);
});
