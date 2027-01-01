import type { Subject } from "@repo/accounts/contract";
import { inEnglish } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { checkPerson, Database, keepThingsOf, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { SqlClient } from "effect/sql/SqlClient";

import { type orders, OrdersOfPerson } from "../contract/orders.ts";
import { newLink } from "../order-page/url.ts";
import { forgetBegun, readBegun } from "../orders/forget-begun.ts";
import { countsAsPurchase, testPurchase } from "../orders/sales.ts";
import { needsBuyer } from "../staff/list.ts";
import { forVisitors } from "../texts/index.ts";

const readCounts = rowsOf(OrdersOfPerson);

/** What the list of people says of each who has bought. One that was cancelled doesn't count. */
export const countForPeople = Effect.fnUntraced(function* ({
  people,
}: InputOf<typeof orders, "of_people">) {
  yield* checkPerson("people.read");
  const { sql } = yield* Database;
  // The plus sign keeps SQLite from going through all orders that were ever placed.
  return yield* readCounts(sql`SELECT person_id AS person, count(*) AS orders,
      max(placed_at) AS last
    FROM json_each(${JSON.stringify(people)}) wanted
      JOIN shop_orders ON person_id = wanted.value
    WHERE +status = 'placed' AND NOT ${sql.literal(testPurchase)}
      AND (${sql.literal(countsAsPurchase)})
    GROUP BY person_id`);
});

/** By which staff narrow the list of people. */
export const buyers = Effect.succeed([
  {
    name: "buyers",
    needs: "orders.read" as const,
    isIn: `EXISTS (SELECT 1 FROM shop_orders WHERE person_id = accounts.id AND +status = 'placed' AND NOT ${testPurchase} AND (${countsAsPurchase}))`,
  },
]);

export const begunBy = (sql: SqlClient, { account, addresses }: Subject) =>
  sql`person_id IS NULL AND paid_at IS NULL AND released_at IS NULL AND status <> 'placed' AND (account_id = ${account}
    OR (account_id IS NULL AND lower(email) IN
      (SELECT lower(value) FROM json_each(${JSON.stringify(addresses)}))))`;

/** A guest's cart belongs to the buyer only while the checkout still names their order. */
export const cartsOf = (sql: SqlClient, who: Subject) =>
  sql`SELECT owner FROM shop_carts WHERE owner = ${who.account}
    OR order_id IN (SELECT id FROM shop_orders WHERE ${begunBy(sql, who)})`;

const stillOpen = forVisitors.said("account.order");

/**
 * Blanks whatever names the person on their orders, and what staff wrote about these goes with them. The
 * orders and their amounts stay, because the business has to account for them. While something is still
 * to be paid, sent or collected, nobody could do that without a name. What they began and didn't pay is
 * in no books, so it goes, also if they typed one of their addresses without signing in. No link in an
 * old email opens an order any more.
 */
export const eraseOrders = Effect.fnUntraced(function* (
  who: Subject & { readonly restoring?: boolean },
) {
  const { account, restoring } = who;
  const { sql, batch } = yield* Database;
  if (!restoring) {
    const [open] = yield* sql`SELECT 1 FROM shop_orders WHERE person_id = ${account}
    AND ${needsBuyer(sql)} LIMIT 1`;
    if (open)
      return yield* new Refusal({
        code: "in_use",
        message: inEnglish(stillOpen),
        says: stillOpen,
      });
  }
  const carts = cartsOf(sql, who);
  yield* batch([
    sql`DELETE FROM shop_holds WHERE order_id IN
      (SELECT order_id FROM shop_carts WHERE owner IN (${carts}))`,
    sql`DELETE FROM shop_cart_lines WHERE owner IN (${carts})`,
    sql`DELETE FROM shop_carts WHERE owner IN (${carts})`,
  ]);
  yield* forgetBegun(
    yield* readBegun(sql`SELECT id, payment_id FROM shop_orders
      WHERE ${begunBy(sql, who)}`),
  );
  const theirs = sql<object>`SELECT id FROM shop_orders WHERE person_id = ${account}`;
  yield* batch([
    ...(yield* keepThingsOf(account, { kind: "order", ids: theirs })),
    sql`UPDATE shop_return_requests SET message='' WHERE order_id IN (${theirs})`,
    sql`DELETE FROM shop_bookings WHERE order_id IN (${theirs})`,
    sql`DELETE FROM shop_order_terms WHERE order_id IN (${theirs})
      AND term <> (SELECT reference FROM shop_order_details o WHERE o.id = order_id)`,
    sql`UPDATE shop_order_lines SET note = '' WHERE order_id IN (${theirs})`,
    sql`UPDATE shop_order_sales SET billing = NULL,
      tax_terms = json_remove(tax_terms, '$.quotedAddress') WHERE order_id IN (${theirs})`,
    sql`UPDATE shop_parcels SET tracking = NULL, tracking_url = NULL, tracking_history = '[]',
      buyer_name = NULL, recipient = NULL, address = NULL WHERE order_id IN (${theirs})`,
    sql`UPDATE shop_orders SET return_to = '/', came_from = '/', name = NULL, email = NULL, phone = NULL, recipient = NULL, address = NULL,
      tax_terms = json_remove(tax_terms, '$.quotedAddress'),
      guest = NULL, account_id = NULL, person_id = NULL, link = ${newLink(sql)}
      WHERE person_id = ${account}`,
  ]);
});
