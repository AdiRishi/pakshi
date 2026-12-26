import { chooseLanguage } from "@repo/data";
import { newSecret } from "@repo/definition/values";
import { Call, Database, Refusal, Site } from "@repo/module/runtime";
import { inLanguage } from "@repo/pages";
import { checkKeys, holdFor } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { cartOwner, currentBuyer } from "../cart/owner.ts";
import { readCart } from "../cart/read.ts";
import type { ShopInput } from "../contract/index.ts";
import { orderUrl } from "../order-page/url.ts";
import { holdThings } from "../orders/holds.ts";
import { orderById, type OrderRow } from "../orders/rows.ts";
import { again, changed } from "../refusals.ts";
import { shopOfSite } from "../site.ts";
import { cashSettings } from "./cash.ts";

/** Pakshi's page for this checkout, which every site has. */
export const pageOf = (secret: string) => `/pakshi/checkout/${secret}`;

/** The page for the address and the delivery, as a path. It can be on a page of the site's own. */
export const checkoutPath = Effect.fnUntraced(function* ({
  secret,
  language,
}: Pick<OrderRow, "secret" | "language">) {
  const { checkout: own } = (yield* Call).release.definition.pages;
  if (own === undefined) return pageOf(secret);
  const url = yield* inLanguage(new URL(own, (yield* Site).address), language);
  url.searchParams.set("checkout", secret);
  return `${url.pathname}${url.search}`;
});

export const startCheckout = Effect.fn("shop.checkout")(function* (
  input: ShopInput<"shop.checkout">,
) {
  const owner = yield* cartOwner;
  const order = yield* again(open(owner, input));
  return { url: new URL(yield* checkoutPath(order), (yield* Site).address).href };
});

/** Keeps what there is of the cart, for the order that is open already or for a new one. */
const open = Effect.fnUntraced(function* (
  owner: string,
  { language: asked, cameFrom }: ShopInput<"shop.checkout">,
) {
  const { sql, batch, guard } = yield* Database;
  const { currency } = yield* shopOfSite;
  const language = yield* chooseLanguage(asked);
  const cart = yield* readCart(owner, language);
  if (!cart.lines.length)
    return yield* new Refusal({
      code: "condition",
      message: "The cart is empty, so there is nothing to check out.",
      fix: "Show the button only if cart.count is above 0.",
    });
  // Without a provider, people can still pay at the door.
  if (!(yield* cashSettings(currency)).is_on) yield* checkKeys(currency);
  const { accountId, guest } = yield* currentBuyer;
  const now = yield* Clock.currentTimeMillis;
  const known = cart.order === null ? null : yield* orderById(cart.order);
  const order =
    known?.status === "draft"
      ? known
      : {
          id: crypto.randomUUID(),
          secret: newSecret(20),
          link: newSecret(20),
          held_until: null,
        };
  const items = cart.lines.flatMap(({ variant, given }) =>
    given > 0 ? [{ variant, quantity: given }] : [],
  );
  const page = yield* orderUrl({ link: order.link, language });
  const visit = {
    language,
    follows_browser: Number(asked === null),
    return_to: page.pathname + page.search,
    came_from: cameFrom,
    updated_at: now,
  };
  yield* batch([
    guard(
      changed,
      sql`SELECT 1 FROM shop_carts WHERE owner = ${owner} AND order_id IS NOT ${cart.order}`,
    ),
    order === known
      ? sql`UPDATE shop_orders SET ${sql.update(visit)} WHERE id = ${order.id} AND status = 'draft'`
      : sql`INSERT INTO shop_orders ${sql.insert({
          ...order,
          ...visit,
          status: "draft",
          account_id: accountId,
          guest,
          currency,
        })}`,
    sql`UPDATE shop_carts SET order_id = ${order.id}, updated_at = ${now} WHERE owner = ${owner}`,
    ...(yield* holdThings(order, items, now + holdFor)),
  ]);
  return { secret: order.secret, language };
});
